using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Xml.Linq;

namespace LiveStatsEncoder.Core;

public interface IDeviceReader : IDisposable
{
    /// <summary>Texto curto sobre o aparelho, preenchido depois de uma leitura que respondeu (ex.: "OBS 31").</summary>
    string? Info { get; }
    Task<ReaderResult> ReadAsync(CancellationToken ct);
}

public static class ReaderFactory
{
    public static IDeviceReader Create(DeviceConfig d) => d.Kind switch
    {
        Kinds.Obs => new ObsReader(d.Host, d.Port, d.Password),
        Kinds.Vmix => new VmixReader(d.Host, d.Port, d.User, d.Password),
        Kinds.Blackmagic => new BlackmagicReader(d.Host, d.Port),
        _ => throw new ArgumentException("tipo desconhecido"),
    };

    internal static HttpClient NovoHttp() => new(new SocketsHttpHandler
    {
        UseProxy = false,          // aparelhos são da rede local: nunca passa por proxy
        AllowAutoRedirect = false, // nunca segue redirecionamento (poderia sair da rede local)
        ConnectTimeout = TimeSpan.FromSeconds(3),
    }) { Timeout = TimeSpan.FromSeconds(3) };

    internal static bool Recusou(Exception e)
    {
        for (var x = e; x != null; x = x.InnerException)
            if (x is SocketException { SocketErrorCode: SocketError.ConnectionRefused }) return true;
        return false;
    }

    internal static string Host(string h) => h.Contains(':') ? $"[{h}]" : h;
}

// ---------------------------------------------------------------- OBS (obs-websocket v5)

/// <summary>Bitrate (delta de bytes), perda numa janela de 30 s e congestionamento a partir das leituras do OBS.</summary>
public sealed class ObsMetrics
{
    private readonly record struct Amostra(long T, long Bytes, long Skipped, long Total);
    private readonly List<Amostra> _a = new();
    public const long JanelaPerdaMs = 30_000;

    public void Reset() => _a.Clear();

    public (int? bitrateKbps, double? lostPct) Add(long tMs, long bytes, long skipped, long total)
    {
        if (_a.Count > 0 && (bytes < _a[^1].Bytes || total < _a[^1].Total)) _a.Clear(); // contadores zeraram: nova transmissão
        _a.Add(new Amostra(tMs, bytes, skipped, total));
        // mantém só o que cabe na janela (a amostra mais velha dentro dos 30 s é a base)
        while (_a.Count > 2 && _a[1].T <= tMs - JanelaPerdaMs) _a.RemoveAt(0);

        int? bitrate = null;
        if (_a.Count >= 2)
        {
            var prev = _a[^2];
            var dt = (tMs - prev.T) / 1000.0;
            if (dt > 0) bitrate = (int)Math.Round((bytes - prev.Bytes) * 8 / 1000.0 / dt);
        }
        double? lost = null;
        if (_a.Count >= 2)
        {
            var b = _a[0];
            var dTotal = total - b.Total;
            if (dTotal > 0) lost = Math.Clamp((skipped - b.Skipped) * 100.0 / dTotal, 0, 100);
        }
        return (bitrate, lost);
    }
}

public sealed class ObsReader : IDeviceReader
{
    private readonly string _host, _senha;
    private readonly int _porta;
    private readonly Func<long> _agoraMs;
    private readonly ObsMetrics _m = new();
    private ClientWebSocket? _ws;
    private int _seq;
    public string? Info { get; private set; }

    public ObsReader(string host, int porta, string senha, Func<long>? agoraMs = null)
    {
        _host = host; _porta = porta; _senha = senha ?? "";
        var sw = System.Diagnostics.Stopwatch.StartNew();
        _agoraMs = agoraMs ?? (() => sw.ElapsedMilliseconds);
    }

    private sealed class SenhaRecusadaException : Exception { }

    public async Task<ReaderResult> ReadAsync(CancellationToken ct)
    {
        if (!NetGuard.IsPrivateHost(_host)) return new ReaderResult(Situacao.Inacessivel, Detalhe: "IP fora da rede local");
        try
        {
            if (_ws is not { State: WebSocketState.Open }) await ConectarAsync(ct);
            using var st = await PedirAsync("GetStreamStatus", ct);
            var d = st.RootElement.GetProperty("d").GetProperty("responseData");
            var ativo = d.GetProperty("outputActive").GetBoolean();
            var reconectando = d.TryGetProperty("outputReconnecting", out var rc) && rc.GetBoolean();
            if (reconectando)
            {
                _m.Reset();
                return new ReaderResult(Situacao.Interrompido, Detalhe: "O OBS está reconectando");
            }
            if (!ativo)
            {
                _m.Reset();
                return new ReaderResult(Situacao.Parado);
            }
            long bytes = Long(d, "outputBytes"), skipped = Long(d, "outputSkippedFrames"), total = Long(d, "outputTotalFrames");
            double? congest = d.TryGetProperty("outputCongestion", out var cg) && cg.ValueKind == JsonValueKind.Number
                ? cg.GetDouble() * 100 : null;
            double? fps = null;
            using var stats = await PedirAsync("GetStats", ct);
            if (stats.RootElement.GetProperty("d").GetProperty("responseData").TryGetProperty("activeFps", out var af) && af.ValueKind == JsonValueKind.Number)
                fps = af.GetDouble();
            var (br, lost) = _m.Add(_agoraMs(), bytes, skipped, total);
            return new ReaderResult(Situacao.Transmitindo, br, lost, congest, fps);
        }
        catch (SenhaRecusadaException)
        {
            Fechar();
            return new ReaderResult(Situacao.SenhaRecusada, Detalhe: "Senha do WebSocket recusada");
        }
        catch (Exception e)
        {
            Fechar();
            _m.Reset();
            if (ReaderFactory.Recusou(e))
                return new ReaderResult(Situacao.WsDesligado, Detalhe: "Porta fechada: o servidor WebSocket do OBS está desligado");
            return new ReaderResult(Situacao.Inacessivel, Detalhe: "Sem resposta do OBS");
        }
    }

    private async Task ConectarAsync(CancellationToken ct)
    {
        Fechar();
        var ws = new ClientWebSocket();
        ws.Options.AddSubProtocol("obswebsocket.json");
        ws.Options.Proxy = null;
        _ws = ws;
        await ws.ConnectAsync(new Uri($"ws://{ReaderFactory.Host(_host)}:{_porta}"), ct);

        using var hello = await ReceberAsync(ct);
        var root = hello.RootElement;
        if (root.GetProperty("op").GetInt32() != 0) throw new InvalidDataException("sem Hello");
        var hd = root.GetProperty("d");
        if (hd.TryGetProperty("obsStudioVersion", out var ov) && ov.ValueKind == JsonValueKind.String)
            Info = "OBS " + ov.GetString();
        else if (hd.TryGetProperty("obsWebSocketVersion", out var wv))
            Info = "obs-websocket " + wv.GetString();

        string? auth = null;
        if (hd.TryGetProperty("authentication", out var a) && a.ValueKind == JsonValueKind.Object)
            auth = ResponderDesafio(_senha, a.GetProperty("salt").GetString()!, a.GetProperty("challenge").GetString()!);

        var identify = auth == null
            ? new Dictionary<string, object> { ["rpcVersion"] = 1, ["eventSubscriptions"] = 0 }
            : new Dictionary<string, object> { ["rpcVersion"] = 1, ["authentication"] = auth, ["eventSubscriptions"] = 0 };
        await EnviarAsync(new Dictionary<string, object> { ["op"] = 1, ["d"] = identify }, ct);

        using var ok = await ReceberAsync(ct);
        if (ok.RootElement.GetProperty("op").GetInt32() != 2) throw new InvalidDataException("sem Identified");
    }

    /// <summary>obs-websocket v5: secret = base64(sha256(senha+salt)); auth = base64(sha256(secret+challenge)).</summary>
    public static string ResponderDesafio(string senha, string salt, string challenge)
    {
        var secret = Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(senha + salt)));
        return Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(secret + challenge)));
    }

    private async Task<JsonDocument> PedirAsync(string tipo, CancellationToken ct)
    {
        var id = "ls" + Interlocked.Increment(ref _seq);
        await EnviarAsync(new Dictionary<string, object>
        {
            ["op"] = 6,
            ["d"] = new Dictionary<string, object> { ["requestType"] = tipo, ["requestId"] = id },
        }, ct);
        for (var i = 0; i < 20; i++)
        {
            var doc = await ReceberAsync(ct);
            var r = doc.RootElement;
            if (r.GetProperty("op").GetInt32() == 7 && r.GetProperty("d").GetProperty("requestId").GetString() == id)
            {
                if (!r.GetProperty("d").GetProperty("requestStatus").GetProperty("result").GetBoolean())
                {
                    doc.Dispose();
                    throw new InvalidDataException("pedido recusado");
                }
                return doc;
            }
            doc.Dispose();
        }
        throw new InvalidDataException("sem resposta");
    }

    private Task EnviarAsync(object msg, CancellationToken ct) =>
        _ws!.SendAsync(JsonSerializer.SerializeToUtf8Bytes(msg), WebSocketMessageType.Text, true, ct);

    private async Task<JsonDocument> ReceberAsync(CancellationToken ct)
    {
        var buf = new byte[8192];
        using var ms = new MemoryStream();
        while (true)
        {
            var r = await _ws!.ReceiveAsync(buf, ct);
            if (r.MessageType == WebSocketMessageType.Close)
            {
                if ((int?)r.CloseStatus == 4009 || (int?)_ws.CloseStatus == 4009) throw new SenhaRecusadaException();
                throw new InvalidDataException("conexão fechada");
            }
            ms.Write(buf, 0, r.Count);
            if (ms.Length > 1_000_000) throw new InvalidDataException("mensagem grande demais");
            if (r.EndOfMessage) break;
        }
        ms.Position = 0;
        return JsonDocument.Parse(ms);
    }

    private static long Long(JsonElement d, string nome) =>
        d.TryGetProperty(nome, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt64() : 0;

    private void Fechar()
    {
        try { _ws?.Dispose(); } catch { }
        _ws = null;
    }

    public void Dispose() => Fechar();
}

// ---------------------------------------------------------------- vMix

public sealed class VmixReader : IDeviceReader
{
    private readonly string _host;
    private readonly int _porta;
    private readonly HttpClient _http = ReaderFactory.NovoHttp();
    public string? Info { get; private set; }

    private readonly VmixConexoes _conexoes;

    public VmixReader(string host, int porta, string? usuario = null, string? senha = null, VmixConexoes? conexoes = null)
    {
        _host = host; _porta = porta; _conexoes = conexoes ?? new VmixConexoes();
        if (!string.IsNullOrEmpty(senha))
            _http.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Basic",
                Convert.ToBase64String(Encoding.UTF8.GetBytes((string.IsNullOrEmpty(usuario) ? "admin" : usuario) + ":" + senha)));
    }

    public async Task<ReaderResult> ReadAsync(CancellationToken ct)
    {
        if (!NetGuard.IsPrivateHost(_host)) return new ReaderResult(Situacao.Inacessivel, Detalhe: "IP fora da rede local");
        try
        {
            using var resp = await _http.GetAsync($"http://{ReaderFactory.Host(_host)}:{_porta}/api", ct);
            if (resp.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return new ReaderResult(Situacao.SenhaRecusada, Detalhe: "Usuário ou senha do vMix recusados");
            if (resp.StatusCode != HttpStatusCode.OK)
                return new ReaderResult(Situacao.Inacessivel, Detalhe: "O vMix respondeu com erro " + (int)resp.StatusCode);
            var xml = XDocument.Parse(await resp.Content.ReadAsStringAsync(ct));
            var ed = xml.Root?.Element("edition")?.Value;
            var ver = xml.Root?.Element("version")?.Value;
            Info = string.IsNullOrWhiteSpace(ver) ? "vMix" : $"vMix {ver}";
            var transmitindo = xml.Descendants("streaming").Any(x => x.Value.Trim().Equals("True", StringComparison.OrdinalIgnoreCase)
                || x.Attributes().Any(a => a.Value.Trim().Equals("True", StringComparison.OrdinalIgnoreCase))); // <streaming channel1="True">
            _ = ed;
            if (_conexoes.Avaliar(_host, transmitindo) == Opiniao.Interrompido)
                return new ReaderResult(Situacao.Interrompido, Detalhe: "conexão com o destino caiu");
            return new ReaderResult(transmitindo ? Situacao.Transmitindo : Situacao.Parado);
        }
        catch (Exception)
        {
            return new ReaderResult(Situacao.Inacessivel, Detalhe: "Sem resposta do vMix (confira o Web Controller)");
        }
    }

    public void Dispose() => _http.Dispose();
}

// ---------------------------------------------------------------- Blackmagic

public sealed class BlackmagicReader : IDeviceReader
{
    private readonly string _host;
    private readonly int _porta;
    private readonly HttpClient _http = ReaderFactory.NovoHttp();
    private string? _produto;
    public string? Info => _produto;

    public BlackmagicReader(string host, int porta) { _host = host; _porta = porta; }

    private string Base => $"http://{ReaderFactory.Host(_host)}:{_porta}/control/api/v1";

    public async Task<ReaderResult> ReadAsync(CancellationToken ct)
    {
        if (!NetGuard.IsPrivateHost(_host)) return new ReaderResult(Situacao.Inacessivel, Detalhe: "IP fora da rede local");
        try
        {
            // Somente /livestreams/0 e /system/product. NUNCA /livestreams/0/activePlatform (traz a chave de transmissão).
            using var resp = await _http.GetAsync(Base + "/livestreams/0", ct);
            if (resp.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return new ReaderResult(Situacao.SenhaRecusada, Detalhe: "O aparelho recusou o acesso");
            if (resp.StatusCode != HttpStatusCode.OK)
                return new ReaderResult(Situacao.Inacessivel, Detalhe: "O aparelho respondeu com erro " + (int)resp.StatusCode);
            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(ct));
            var r = doc.RootElement;
            var status = r.TryGetProperty("status", out var s) ? s.GetString() ?? "" : "";
            double? cache = r.TryGetProperty("cache", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetDouble() : null;
            int? kbps = r.TryGetProperty("bitrate", out var b) && b.ValueKind == JsonValueKind.Number
                ? (int)Math.Round(b.GetDouble() / 1000.0) : null;

            if (_produto == null) await LerProdutoAsync(ct);

            switch (status)
            {
                case "Streaming": return new ReaderResult(Situacao.Transmitindo, kbps, CachePct: cache);
                case "Connecting": return new ReaderResult(Situacao.Conectando, Detalhe: "Conectando à plataforma");
                case "Interrupted": return new ReaderResult(Situacao.Interrompido, CachePct: cache, Detalhe: "Transmissão interrompida, reconectando");
                case "Flushing": return new ReaderResult(Situacao.Parado, CachePct: cache, Detalhe: "Finalizando o envio do cache");
                case "Idle": return new ReaderResult(Situacao.Parado);
                default: return new ReaderResult(Situacao.Inacessivel, Detalhe: "Resposta inesperada do aparelho");
            }
        }
        catch (Exception)
        {
            return new ReaderResult(Situacao.Inacessivel, Detalhe: "Sem resposta do aparelho");
        }
    }

    private async Task LerProdutoAsync(CancellationToken ct)
    {
        try
        {
            using var resp = await _http.GetAsync(Base + "/system/product", ct);
            if (!resp.IsSuccessStatusCode) return;
            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(ct));
            foreach (var campo in new[] { "productName", "deviceName", "model" })
                if (doc.RootElement.TryGetProperty(campo, out var v) && v.ValueKind == JsonValueKind.String)
                { _produto = v.GetString(); return; }
        }
        catch (Exception) { /* nome é opcional */ }
    }

    public void Dispose() => _http.Dispose();
}
