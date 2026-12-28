using System.Collections.Concurrent;

namespace LiveStatsEncoder.Core;

public enum ServerState { SemPin, Conectado, SemConexao, PinRecusado, Pausado }

public sealed record DeviceStatus(DeviceConfig Device, Reading? Ultima, string? Info, string? Rejeicao);

public sealed record EngineSnapshot(
    ServerState Server, string ServerDetalhe, int Limite, DateTimeOffset? UltimoEnvio, int Pendentes,
    IReadOnlyList<DeviceStatus> Devices);

/// <summary>Consulta os aparelhos a cada 2 s e envia em lote ao servidor. Sem UI: testável com servidores locais.</summary>
public sealed class Engine : IDisposable
{
    public static readonly TimeSpan Intervalo = TimeSpan.FromSeconds(2);
    public static readonly TimeSpan TimeoutAparelho = TimeSpan.FromSeconds(3);

    private readonly object _o = new();
    private readonly Func<DeviceConfig, IDeviceReader> _fabrica;
    private readonly Func<string, string, ServerClient> _novoCliente;
    private readonly Func<long> _agora;
    private readonly ReadingBuffer _buffer;
    private readonly Dictionary<string, (DeviceConfig cfg, IDeviceReader rd)> _readers = new();
    private readonly ConcurrentDictionary<string, Reading> _ultimas = new();
    private readonly ConcurrentDictionary<string, string> _rejeitadas = new();
    private ServerClient? _cliente;
    private List<DeviceConfig> _devices = new();
    private string _url = "", _pin = "";
    private bool _pausado;
    private ServerState _estado = ServerState.SemPin;
    private string _detalhe = "";
    private int _limite = 30;
    private DateTimeOffset? _ultimoEnvio;
    private CancellationTokenSource? _cts;
    private Task? _loop;

    public event Action<EngineSnapshot>? Mudou;

    public Engine(Func<DeviceConfig, IDeviceReader>? fabrica = null, Func<string, string, ServerClient>? novoCliente = null, Func<long>? agoraUnix = null)
    {
        _fabrica = fabrica ?? ReaderFactory.Create;
        _novoCliente = novoCliente ?? ((u, p) => new ServerClient(u, p));
        _agora = agoraUnix ?? (() => DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        _buffer = new ReadingBuffer(_agora);
    }

    public void Configurar(string serverUrl, string pin, IEnumerable<DeviceConfig> devices, bool pausado = false)
    {
        lock (_o)
        {
            if (serverUrl != _url || pin != _pin)
            {
                _cliente?.Dispose();
                _cliente = string.IsNullOrEmpty(pin) ? null : _novoCliente(serverUrl, pin);
                _buffer.Limpar();
                _estado = string.IsNullOrEmpty(pin) ? ServerState.SemPin : ServerState.Conectado;
                _detalhe = "";
            }
            _url = serverUrl; _pin = pin; _pausado = pausado;
            _devices = devices.ToList();
            var chaves = _devices.Select(d => d.Key).ToHashSet();
            foreach (var k in _readers.Keys.Where(k => !chaves.Contains(k)).ToList())
            {
                _readers[k].rd.Dispose(); _readers.Remove(k);
                _ultimas.TryRemove(k, out _); _rejeitadas.TryRemove(k, out _);
            }
            foreach (var d in _devices)
            {
                if (_readers.TryGetValue(d.Key, out var cur) && cur.cfg == d) continue;
                cur.rd?.Dispose();
                _readers[d.Key] = (d, _fabrica(d));
                _rejeitadas.TryRemove(d.Key, out _);
            }
        }
    }

    public void Pausar(bool p) { lock (_o) _pausado = p; Notificar(); }

    public EngineSnapshot Snapshot()
    {
        lock (_o)
        {
            var estado = _pausado && _estado != ServerState.SemPin ? ServerState.Pausado : _estado;
            var devs = _devices.Select(d => new DeviceStatus(d,
                _ultimas.TryGetValue(d.Key, out var r) ? r : null,
                _readers.TryGetValue(d.Key, out var x) ? x.rd.Info : null,
                _rejeitadas.TryGetValue(d.Key, out var rj) ? rj : null)).ToList();
            return new EngineSnapshot(estado, _detalhe, _limite, _ultimoEnvio, _buffer.Count, devs);
        }
    }

    public void Iniciar()
    {
        if (_loop != null) return;
        _cts = new CancellationTokenSource();
        var ct = _cts.Token;
        _loop = Task.Run(async () =>
        {
            using var t = new PeriodicTimer(Intervalo);
            do { try { await UmCicloAsync(ct); } catch (OperationCanceledException) { break; } catch (Exception) { /* nunca derruba o laço */ } }
            while (await t.WaitForNextTickAsync(ct).ConfigureAwait(false));
        }, ct);
    }

    public void Parar()
    {
        _cts?.Cancel();
        try { _loop?.Wait(2000); } catch (Exception) { }
        _loop = null;
    }

    public async Task TentarDeNovoAsync(CancellationToken ct = default) => await EnviarPendentesAsync(ct);

    /// <summary>Um ciclo: consulta todos os aparelhos em paralelo e envia o que estiver pendente.</summary>
    public async Task UmCicloAsync(CancellationToken ct = default)
    {
        List<(DeviceConfig cfg, IDeviceReader rd)> lista;
        bool pausado;
        lock (_o) { lista = _readers.Values.ToList(); pausado = _pausado; }
        if (pausado) { Notificar(); return; }

        var ts = _agora();
        var leituras = await Task.WhenAll(lista.Select(async x =>
        {
            using var c = CancellationTokenSource.CreateLinkedTokenSource(ct);
            c.CancelAfter(TimeoutAparelho);
            ReaderResult r;
            try { r = await x.rd.ReadAsync(c.Token); }
            catch (Exception) { r = new ReaderResult(Situacao.Inacessivel, Detalhe: "Sem resposta do aparelho"); }
            return Reading.From(x.cfg, r, ts);
        }));
        ct.ThrowIfCancellationRequested();

        foreach (var l in leituras) _ultimas[l.Key] = l;
        bool aceita;
        lock (_o) aceita = _estado != ServerState.PinRecusado && _cliente != null;
        if (aceita) _buffer.Add(leituras);
        await EnviarPendentesAsync(ct);
    }

    private async Task EnviarPendentesAsync(CancellationToken ct)
    {
        ServerClient? cli;
        lock (_o) { cli = _cliente; if (_estado == ServerState.PinRecusado) cli = null; }
        if (cli == null) { Notificar(); return; }

        for (var i = 0; i < 20; i++) // recupera atraso em lotes, sem prender o ciclo
        {
            var lote = _buffer.Proximo();
            if (lote.Count == 0) break;
            var r = await cli.EnviarAsync(lote, ct);
            lock (_o)
            {
                if (r.Outcome == SendOutcome.Ok)
                {
                    _buffer.Remover(lote.Count);
                    _estado = ServerState.Conectado; _detalhe = "";
                    _ultimoEnvio = DateTimeOffset.UtcNow;
                    if (r.Limite is { } lim) _limite = lim;
                    foreach (var k in lote.Select(x => x.Key).Distinct()) _rejeitadas.TryRemove(k, out _);
                    foreach (var rj in r.Rejected ?? Array.Empty<Rejeicao>()) _rejeitadas[rj.Key] = rj.Reason;
                }
                else if (r.Outcome == SendOutcome.PinRecusado)
                {
                    _estado = ServerState.PinRecusado; _buffer.Limpar();
                    _detalhe = "PIN recusado: confira se é o PIN atual do conjunto.";
                }
                else { _estado = ServerState.SemConexao; _detalhe = r.Detalhe; }
            }
            if (r.Outcome != SendOutcome.Ok) break;
        }
        Notificar();
    }

    private void Notificar() => Mudou?.Invoke(Snapshot());

    public void Dispose()
    {
        Parar();
        lock (_o) { foreach (var x in _readers.Values) x.rd.Dispose(); _readers.Clear(); _cliente?.Dispose(); }
    }
}
