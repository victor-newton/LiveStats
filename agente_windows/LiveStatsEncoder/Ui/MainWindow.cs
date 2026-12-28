using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using LiveStatsEncoder.Core;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace LiveStatsEncoder.Ui;

/// <summary>Janela sem moldura do sistema: a barra, os botões e todo o conteúdo são a página HTML aprovada (WebView2).</summary>
internal sealed class MainWindow : Form
{
    [DllImport("user32.dll")] private static extern bool ReleaseCapture();
    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr h, int msg, int w, int l);

    private readonly AppConfig _cfg;
    private readonly Action _salvar;
    private readonly Engine _engine;
    private readonly WebView2 _wv = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(0x0e, 0x11, 0x19) };
    private readonly string? _demo;
    private bool _pronto, _trocando, _aguardandoPrimeiro;
    private EngineSnapshot? _ultimo;

    public bool Sair { get; set; }
    public event Action? AoOcultar;
    public event Action<EngineSnapshot>? AoMudar;

    public MainWindow(AppConfig cfg, Action salvar, Engine engine, string? demo = null)
    {
        _cfg = cfg; _salvar = salvar; _engine = engine; _demo = demo;
        FormBorderStyle = FormBorderStyle.None; StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(460, 640); BackColor = Color.FromArgb(0x0e, 0x11, 0x19);
        Text = "LiveStats Encoder"; Icon = Icones.Carregar("app"); ShowInTaskbar = true;
        Controls.Add(_wv);
        FormClosing += (_, e) => { if (!Sair) { e.Cancel = true; Hide(); AoOcultar?.Invoke(); } };
        Load += async (_, _) => await IniciarWebAsync();
    }

    // O formulário sem borda precisa do estilo de janela normal para minimizar pela barra de tarefas.
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.Style |= 0x20000; return p; } }

    private async Task IniciarWebAsync()
    {
        var pasta = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LiveStats Encoder", "webview");
        var env = await CoreWebView2Environment.CreateAsync(null, pasta);
        await _wv.EnsureCoreWebView2Async(env);
        var c = _wv.CoreWebView2;
        c.Settings.AreDevToolsEnabled = false; c.Settings.AreDefaultContextMenusEnabled = false; c.Settings.IsStatusBarEnabled = false;
        c.Settings.AreBrowserAcceleratorKeysEnabled = false; c.Settings.IsZoomControlEnabled = false; c.Settings.IsGeneralAutofillEnabled = false;
        c.Settings.IsPasswordAutosaveEnabled = false;
        // nada de internet: a página é local e qualquer navegação ou janela nova é bloqueada
        c.NavigationStarting += (_, e) => { if (!e.Uri.StartsWith("data:") && e.Uri != "about:blank") e.Cancel = true; };
        c.NewWindowRequested += (_, e) => e.Handled = true;
        c.WebMessageReceived += async (_, e) => { try { await TratarAsync(JsonNode.Parse(e.WebMessageAsJson)!.AsObject()); } catch (Exception) { } };
        c.NavigateToString(Icones.Recurso("index.html").Replace("/*@CSS@*/", Icones.Recurso("app.css")).Replace("/*@JS@*/", Icones.Recurso("app.js")));
    }

    private void Postar(JsonObject o) { if (_pronto && _wv.CoreWebView2 != null) _wv.CoreWebView2.PostWebMessageAsJson(o.ToJsonString()); }

    private async Task TratarAsync(JsonObject m)
    {
        switch ((string?)m["a"])
        {
            case "pronto": _pronto = true; if (_demo != null) await DemoAsync(); else EnviarEstado(); break;
            case "arrastar": ReleaseCapture(); SendMessage(Handle, 0xA1, 2, 0); break;
            case "minimizar": WindowState = FormWindowState.Minimized; break;
            case "fechar": Close(); break;
            case "conectar": Conectar((string?)m["pin"] ?? "", (string?)m["url"] ?? ""); break;
            case "trocarPin": _trocando = true; EnviarEstado(); break;
            case "tentarDeNovo": await _engine.TentarDeNovoAsync(); break;
            case "autostart": _cfg.StartWithWindows = (bool)m["on"]!; Autostart.Definir(_cfg.StartWithWindows); _salvar(); break;
            case "editar": Editar((string?)m["key"]); break;
            case "remover": _cfg.Devices.RemoveAll(d => d.Key == (string?)m["key"]); Aplicar(); break;
            case "testar": await TestarAsync(m["device"]!.AsObject()); break;
        }
    }

    // ---------------------------------------------------------------- ações
    private void Conectar(string pin, string url)
    {
        var norm = pin.Replace("-", "").Replace(" ", "").ToUpperInvariant();
        const string alfabeto = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
        if (norm.Length != 12 || !norm.All(alfabeto.Contains))
        { Postar(new JsonObject { ["t"] = "pinErro", ["msg"] = "PIN recusado: confira se é o PIN atual do conjunto." }); return; }
        if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var u) || (u.Scheme != "https" && u.Scheme != "http"))
        { Postar(new JsonObject { ["t"] = "pinErro", ["msg"] = "Endereço do servidor inválido." }); return; }
        _cfg.Pin = $"{norm[..4]}-{norm[4..8]}-{norm[8..]}"; _cfg.ServerUrl = url.Trim().TrimEnd('/');
        _trocando = false; _aguardandoPrimeiro = true;
        Aplicar();
    }

    private void Editar(string? key)
    {
        var d = _cfg.Devices.FirstOrDefault(x => x.Key == key);
        if (d == null) return;
        Postar(new JsonObject
        {
            ["t"] = "editar",
            ["device"] = new JsonObject { ["key"] = d.Key, ["kind"] = d.Kind, ["host"] = d.Host, ["port"] = d.Port, ["name"] = d.Name, ["user"] = d.User, ["password"] = d.Password },
        });
    }

    private async Task TestarAsync(JsonObject o)
    {
        var kind = (string?)o["kind"] ?? "";
        var host = ((string?)o["host"] ?? "").Trim();
        var porta = (int?)o["port"] ?? 0;
        var key = (string?)o["key"];
        void Fim(bool ok, string msg) => Postar(new JsonObject { ["t"] = "teste", ["ok"] = ok, ["msg"] = msg });
        if (kind is not (Kinds.Obs or Kinds.Vmix or Kinds.Blackmagic)) { Fim(false, "Tipo de aparelho inválido."); return; }
        var erro = NetGuard.Validar(host, porta.ToString());
        if (erro != null) { Fim(false, erro); return; }
        var editando = key != null && _cfg.Devices.Any(d => d.Key == key);
        if (!editando && _cfg.Devices.Count >= 30) { Fim(false, "Limite de 30 aparelhos atingido."); return; }
        var nome = ((string?)o["name"])?.Trim();
        var dev = new DeviceConfig(editando ? key! : NetGuard.NovaKey(), kind, string.IsNullOrEmpty(nome) ? $"{Kinds.Rotulo(kind)} · {host}" : nome,
            host, porta, kind == Kinds.Blackmagic ? "" : (string?)o["password"] ?? "", kind == Kinds.Vmix ? ((string?)o["user"] is { Length: > 0 } u ? u : "admin") : "");
        ReaderResult r; string? info;
        using (var rd = ReaderFactory.Create(dev))
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            try { r = await rd.ReadAsync(cts.Token); } catch (Exception) { r = new ReaderResult(Situacao.Inacessivel); }
            info = rd.Info;
        }
        if (Situacao.Respondeu(r.Situacao))
        {
            var i = _cfg.Devices.FindIndex(d => d.Key == dev.Key);
            if (i >= 0) _cfg.Devices[i] = dev; else _cfg.Devices.Add(dev);
            Aplicar();
            Fim(true, $"Respondeu: {info ?? Kinds.Rotulo(kind)}, {r.Situacao}. Aparelho {(editando ? "salvo" : "adicionado")}.");
            return;
        }
        Fim(false, r.Situacao switch
        {
            Situacao.SenhaRecusada => kind == Kinds.Vmix ? "Usuário ou senha recusados. Confira em Web Controller no vMix." : kind == Kinds.Blackmagic ? "O aparelho recusou o acesso." : "Senha recusada. Confira a senha do WebSocket do OBS.",
            Situacao.WsDesligado => $"Porta {porta} fechada. No OBS: Ferramentas, Configurações do Servidor WebSocket, \"Ativar\".",
            _ => $"Sem resposta em 5 s. Confira o IP, a porta {porta} e o firewall do Windows do aparelho.",
        });
    }

    private void Aplicar()
    {
        _salvar();
        _engine.Configurar(_cfg.ServerUrl, _cfg.Pin, _cfg.Devices, _cfg.Paused);
        EnviarEstado();
    }

    // ---------------------------------------------------------------- estado
    public void Atualizar(EngineSnapshot s)
    {
        if (InvokeRequired) { BeginInvoke(() => Atualizar(s)); return; }
        _ultimo = s;
        if (_aguardandoPrimeiro && s.Server == ServerState.PinRecusado)
        {   // PIN digitado errado: volta à primeira tela com o aviso
            _aguardandoPrimeiro = false; _cfg.Pin = ""; _salvar(); _engine.Configurar(_cfg.ServerUrl, "", _cfg.Devices, _cfg.Paused);
            EnviarEstado(); Postar(new JsonObject { ["t"] = "pinErro", ["msg"] = "PIN recusado: confira se é o PIN atual do conjunto." }); return;
        }
        if (s.Server == ServerState.Conectado) _aguardandoPrimeiro = false;
        EnviarEstado();
        AoMudar?.Invoke(s);
    }

    public void EnviarEstado() => Postar(MontarEstado(_ultimo ?? _engine.Snapshot()));

    private JsonObject MontarEstado(EngineSnapshot s)
    {
        var devs = new JsonArray();
        foreach (var d in s.Devices)
        {
            var r = d.Ultima;
            var problema = d.Rejeicao == "limite" || r?.Situacao is Situacao.SenhaRecusada or Situacao.WsDesligado or Situacao.Inacessivel or Situacao.Interrompido;
            devs.Add(new JsonObject
            {
                ["key"] = d.Device.Key, ["kind"] = d.Device.Kind, ["name"] = d.Device.Name, ["endereco"] = d.Device.Endereco, ["porta"] = d.Device.Port,
                ["situacao"] = r?.Situacao, ["bitrate"] = r?.BitrateKbps, ["lost"] = r?.LostPct, ["fps"] = r?.Fps, ["cache"] = r?.CachePct,
                ["detalhe"] = r?.Detalhe, ["rejeicao"] = d.Rejeicao, ["problema"] = problema,
            });
        }
        return new JsonObject
        {
            ["t"] = "state", ["tela"] = string.IsNullOrEmpty(_cfg.Pin) || _trocando ? "conectar" : "lista",
            ["versao"] = ServerClient.Versao.Substring(0, ServerClient.Versao.LastIndexOf('.')), ["serverUrl"] = _cfg.ServerUrl,
            ["server"] = s.Server switch { ServerState.Conectado => "conectado", ServerState.SemConexao => "semconexao", ServerState.PinRecusado => "pinrecusado", ServerState.Pausado => "pausado", _ => "sempin" },
            ["detalhe"] = s.ServerDetalhe, ["limite"] = s.Limite, ["autostart"] = _cfg.StartWithWindows,
            ["ultimoEnvioS"] = s.UltimoEnvio is { } t ? Math.Max(0, (int)(DateTimeOffset.UtcNow - t).TotalSeconds) : null,
            ["devices"] = devs,
        };
    }

    // ---------------------------------------------------------------- modo de comparação (dados da prévia): --demo N arquivo.png
    private async Task DemoAsync()
    {
        JsonObject Dev(string key, string kind, string nome, string end, string? sit, int? br = null, double? lost = null, double? fps = null, double? cache = null, bool prob = false, int porta = 4455) =>
            new() { ["key"] = key, ["kind"] = kind, ["name"] = nome, ["endereco"] = end, ["porta"] = porta, ["situacao"] = sit, ["bitrate"] = br, ["lost"] = lost, ["fps"] = fps, ["cache"] = cache, ["detalhe"] = "", ["rejeicao"] = null, ["problema"] = prob };
        var (n, _) = (_demo!.Split('|')[0], 0);
        var baseO = new JsonObject { ["t"] = "state", ["versao"] = "1.0", ["serverUrl"] = "https://lives.vitex.xyz.br", ["detalhe"] = "", ["limite"] = 30, ["autostart"] = true, ["ultimoEnvioS"] = 2 };
        JsonObject Estado(string tela, string srv, params JsonObject[] devs) { var o = (JsonObject)baseO.DeepClone(); o["tela"] = tela; o["server"] = srv; var a = new JsonArray(); foreach (var d in devs) a.Add(d); o["devices"] = a; return o; }
        switch (n)
        {
            case "1": Postar(Estado("conectar", "sempin")); await Task.Delay(400); Postar(new JsonObject { ["t"] = "pinErro", ["msg"] = "PIN recusado: confira se é o PIN atual do conjunto." }); await _wv.CoreWebView2.ExecuteScriptAsync("document.getElementById('pin').value='4F7K-92QD-M3XA'"); break;
            case "2": Postar(Estado("lista", "conectado",
                Dev("a", "obs", "OBS Estúdio B", "192.168.1.22:4455", "senha_recusada", prob: true), Dev("b", "obs", "OBS Estúdio A", "192.168.1.21:4455", "transmitindo", 8010, 0, 59.9),
                Dev("c", "vmix", "vMix Externa", "192.168.1.31:8088", "transmitindo", porta: 8088), Dev("d", "blackmagic", "Web Presenter", "192.168.1.40", "transmitindo", 9000, null, null, 7, porta: 80))); break;
            case "3": Postar(Estado("lista", "semconexao", Dev("a", "obs", "OBS Estúdio A", "192.168.1.21:4455", "ws_desligado", prob: true), Dev("b", "blackmagic", "Web Presenter", "192.168.1.40", "inacessivel", prob: true, porta: 80))); break;
            default:
                Postar(Estado("lista", "conectado"));
                await Task.Delay(300);
                await _wv.CoreWebView2.ExecuteScriptAsync("abrirDialogo(null);document.getElementById('ip').value='192.168.1.2';document.getElementById('sn').value='senha-exemplo';document.getElementById('nm').value='OBS Estúdio A';document.getElementById('ip').dispatchEvent(new Event('input'));");
                break;
        }
        await Task.Delay(1200);
        var arq = _demo.Split('|')[1];
        using (var fs = File.Create(arq)) await _wv.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
        Sair = true; Close(); Application.Exit();
    }
}
