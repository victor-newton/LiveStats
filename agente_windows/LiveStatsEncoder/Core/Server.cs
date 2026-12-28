using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text;
using System.Text.Json;

namespace LiveStatsEncoder.Core;

public enum SendOutcome { Ok, PinRecusado, SemConexao }

public sealed record Rejeicao(string Key, string Reason);
public sealed record SendResult(SendOutcome Outcome, int Accepted = 0, IReadOnlyList<Rejeicao>? Rejected = null, int? Limite = null, string Detalhe = "");

public sealed class ServerClient : IDisposable
{
    public const int MaxLeiturasPorLote = 60;
    public static readonly string Versao =
        Assembly.GetExecutingAssembly().GetName().Version is { } v ? $"{v.Major}.{v.Minor}.{v.Build}" : "1.0.0";

    private readonly HttpClient _http;
    private readonly string _base;
    private readonly string _pin;

    public ServerClient(string serverUrl, string pin, HttpClient? http = null)
    {
        _base = (serverUrl ?? "").Trim().TrimEnd('/');
        _pin = pin;
        _http = http ?? new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
    }

    public static string CorpoJson(IEnumerable<Reading> leituras) =>
        JsonSerializer.Serialize(new Batch { ProgramVersion = Versao, Readings = leituras.ToList() });

    public async Task<SendResult> EnviarAsync(IReadOnlyList<Reading> lote, CancellationToken ct)
    {
        if (!Uri.TryCreate(_base + "/api/agent/v1/readings", UriKind.Absolute, out var uri))
            return new SendResult(SendOutcome.SemConexao, Detalhe: "Endereço do servidor inválido");
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, uri)
            {
                Content = new StringContent(CorpoJson(lote), Encoding.UTF8, "application/json"),
            };
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _pin);
            using var resp = await _http.SendAsync(req, ct);
            if (resp.StatusCode == HttpStatusCode.Unauthorized) return new SendResult(SendOutcome.PinRecusado);
            if (resp.StatusCode != HttpStatusCode.OK)
                return new SendResult(SendOutcome.SemConexao, Detalhe: "O servidor respondeu com erro " + (int)resp.StatusCode);
            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(ct));
            var r = doc.RootElement;
            var rej = new List<Rejeicao>();
            if (r.TryGetProperty("rejected", out var arr) && arr.ValueKind == JsonValueKind.Array)
                foreach (var x in arr.EnumerateArray())
                    rej.Add(new Rejeicao(x.GetProperty("key").GetString() ?? "", x.GetProperty("reason").GetString() ?? ""));
            return new SendResult(SendOutcome.Ok,
                r.TryGetProperty("accepted", out var ac) ? ac.GetInt32() : lote.Count - rej.Count, rej,
                r.TryGetProperty("limite", out var li) && li.ValueKind == JsonValueKind.Number ? li.GetInt32() : null);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException or KeyNotFoundException or InvalidOperationException)
        {
            if (ct.IsCancellationRequested) throw new OperationCanceledException(ct);
            return new SendResult(SendOutcome.SemConexao, Detalhe: "Sem conexão com o servidor");
        }
    }

    public void Dispose() => _http.Dispose();
}

/// <summary>Fila das leituras que ainda não chegaram ao servidor (até 10 min, só em memória).</summary>
public sealed class ReadingBuffer
{
    public static readonly TimeSpan Retencao = TimeSpan.FromMinutes(10);
    private readonly List<Reading> _l = new();
    private readonly object _o = new();
    private readonly Func<long> _agora;

    public ReadingBuffer(Func<long>? agoraUnix = null) => _agora = agoraUnix ?? (() => DateTimeOffset.UtcNow.ToUnixTimeSeconds());

    public int Count { get { lock (_o) return _l.Count; } }

    public void Add(IEnumerable<Reading> r) { lock (_o) { _l.AddRange(r); Descartar(); } }

    /// <summary>Próximo lote (mais antigas primeiro), sem remover.</summary>
    public List<Reading> Proximo(int max = ServerClient.MaxLeiturasPorLote)
    {
        lock (_o) { Descartar(); return _l.Take(max).ToList(); }
    }

    public void Remover(int n) { lock (_o) _l.RemoveRange(0, Math.Min(n, _l.Count)); }

    public void Limpar() { lock (_o) _l.Clear(); }

    private void Descartar()
    {
        var corte = _agora() - (long)Retencao.TotalSeconds;
        _l.RemoveAll(x => x.Ts < corte);
    }
}
