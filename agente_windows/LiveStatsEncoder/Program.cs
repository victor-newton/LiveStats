using LiveStatsEncoder.Core;
using LiveStatsEncoder.Ui;

namespace LiveStatsEncoder;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if (args.Length == 3 && args[0] == "--demo")
        {   // só para conferir o visual: mostra dados de exemplo da prévia e salva um PNG; não lê nem grava configuração
            Application.Run(new MainWindow(new AppConfig(), () => { }, new Engine(), args[1] + "|" + args[2]));
            return;
        }
        using var mutex = new Mutex(true, @"Local\LiveStatsEncoder.SingleInstance", out var primeira);
        if (!primeira) return; // já está na bandeja
        Application.Run(new TrayApp());
    }
}
