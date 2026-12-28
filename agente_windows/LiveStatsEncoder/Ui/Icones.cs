using System.Reflection;

namespace LiveStatsEncoder.Ui;

/// <summary>Ícones (.ico multi-tamanho 16/32/48/256) embutidos: marca do painel e variantes de estado.</summary>
internal static class Icones
{
    public static Icon Carregar(string nome, int tamanho = 0)
    {
        using var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("LiveStatsEncoder.Assets." + nome + ".ico")!;
        return tamanho > 0 ? new Icon(s, new Size(tamanho, tamanho)) : new Icon(s);
    }
    public static string Recurso(string nome)
    {
        using var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("LiveStatsEncoder.ui." + nome)!;
        using var r = new StreamReader(s, System.Text.Encoding.UTF8);
        return r.ReadToEnd();
    }
}
