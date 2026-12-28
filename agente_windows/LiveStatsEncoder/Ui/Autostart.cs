using Microsoft.Win32;

namespace LiveStatsEncoder.Ui;

internal static class Autostart
{
    private const string Chave = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string Nome = "LiveStatsEncoder";

    public static void Definir(bool ligado)
    {
        try
        {
            using var k = Registry.CurrentUser.OpenSubKey(Chave, true);
            if (k == null) return;
            if (ligado) k.SetValue(Nome, $"\"{Environment.ProcessPath}\"");
            else k.DeleteValue(Nome, false);
        }
        catch (Exception) { /* sem permissão: segue sem iniciar com o Windows */ }
    }
}
