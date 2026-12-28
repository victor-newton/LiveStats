using LiveStatsEncoder.Core;

namespace LiveStatsEncoder.Ui;

internal sealed class TrayApp : ApplicationContext
{
    private readonly ConfigStore _store = new();
    private readonly AppConfig _cfg;
    private readonly Engine _engine = new();
    private readonly MainWindow _form;
    private readonly NotifyIcon _tray = new() { Visible = true };
    private readonly ToolStripMenuItem _pausar = new("Pausar o envio"), _auto = new("Iniciar com o Windows");
    private readonly Icon _ok = Icones.Carregar("ok", SystemInformation.SmallIconSize.Width), _at = Icones.Carregar("atencao", SystemInformation.SmallIconSize.Width), _er = Icones.Carregar("erro", SystemInformation.SmallIconSize.Width), _ag = Icones.Carregar("aguardando", SystemInformation.SmallIconSize.Width);

    public TrayApp()
    {
        _cfg = _store.Carregar();
        _form = new MainWindow(_cfg, () => _store.Salvar(_cfg), _engine);
        _engine.Mudou += _form.Atualizar;
        _form.AoMudar += AtualizarBandeja;
        _engine.Configurar(_cfg.ServerUrl, _cfg.Pin, _cfg.Devices, _cfg.Paused);
        _engine.Iniciar();
        Autostart.Definir(_cfg.StartWithWindows);

        var menu = new ContextMenuStrip();
        menu.Items.Add("Abrir janela", null, (_, _) => Abrir());
        _pausar.Text = _cfg.Paused ? "Retomar o envio" : "Pausar o envio";
        _pausar.Click += (_, _) => { _cfg.Paused = !_cfg.Paused; _engine.Pausar(_cfg.Paused); _store.Salvar(_cfg); _pausar.Text = _cfg.Paused ? "Retomar o envio" : "Pausar o envio"; };
        menu.Items.Add(_pausar); menu.Items.Add(new ToolStripSeparator());
        _auto.CheckOnClick = true; _auto.Checked = _cfg.StartWithWindows;
        _auto.CheckedChanged += (_, _) => { _cfg.StartWithWindows = _auto.Checked; Autostart.Definir(_auto.Checked); _store.Salvar(_cfg); _form.EnviarEstado(); };
        menu.Items.Add(_auto);
        menu.Items.Add("Sair", null, (_, _) => Encerrar());
        _tray.ContextMenuStrip = menu;
        _tray.DoubleClick += (_, _) => Abrir();
        _tray.Icon = _er; _tray.Text = "LiveStats Encoder";
        _form.AoOcultar += () =>
        {
            if (_cfg.AvisouBandeja) return;
            _cfg.AvisouBandeja = true; _store.Salvar(_cfg);
            _tray.ShowBalloonTip(4000, "LiveStats Encoder", "O programa continua rodando na bandeja do Windows.", ToolTipIcon.Info);
        };
        _ = _form.Handle;
        if (string.IsNullOrEmpty(_cfg.Pin)) Abrir();
        else { _form.Show(); _form.Hide(); } // cria o WebView já oculto, na bandeja
    }

    private void Abrir() { _form.Show(); _form.WindowState = FormWindowState.Normal; _form.Activate(); }

    private void AtualizarBandeja(EngineSnapshot s)
    {
        var semLeitura = s.Devices.Count(d => d.Ultima != null && !Situacao.Respondeu(d.Ultima.Situacao));
        var (icone, texto) = s.Server switch
        {
            ServerState.SemConexao => (_er, "Sem conexão com o servidor"),
            ServerState.PinRecusado => (_er, "PIN recusado"),
            ServerState.Pausado => (_ag, "Envio pausado"),
            ServerState.SemPin => (_ag, "Sem PIN: abra a janela"),
            _ when semLeitura > 0 => (_at, $"{semLeitura} aparelhos sem leitura"),
            _ => (_ok, $"Enviando · {s.Devices.Count} aparelhos"),
        };
        _tray.Icon = icone;
        var t = "LiveStats Encoder\n" + texto; _tray.Text = t.Length > 63 ? t[..63] : t;
    }

    private void Encerrar()
    {
        _tray.Visible = false; _engine.Dispose(); _form.Sair = true; _form.Close(); ExitThread();
    }
}
