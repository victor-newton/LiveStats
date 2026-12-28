using System.Text.Json.Serialization;

namespace LiveStatsEncoder.Core;

public static class Situacao
{
    public const string Transmitindo = "transmitindo";
    public const string Parado = "parado";
    public const string Conectando = "conectando";
    public const string Interrompido = "interrompido";
    public const string SenhaRecusada = "senha_recusada";
    public const string WsDesligado = "ws_desligado";
    public const string Inacessivel = "inacessivel";

    /// <summary>O aparelho respondeu (ou seja, o cadastro está certo).</summary>
    public static bool Respondeu(string s) =>
        s is Transmitindo or Parado or Conectando or Interrompido;
}

public static class Kinds
{
    public const string Obs = "obs";
    public const string Vmix = "vmix";
    public const string Blackmagic = "blackmagic";

    public static int PortaPadrao(string kind) => kind switch { Obs => 4455, Vmix => 8088, _ => 80 };
    public static string Rotulo(string kind) => kind switch { Obs => "OBS", Vmix => "vMix", _ => "Blackmagic" };
}

/// <summary>Resultado de uma consulta a um aparelho (sem identificação).</summary>
public sealed record ReaderResult(
    string Situacao,
    int? BitrateKbps = null,
    double? LostPct = null,
    double? CongestionPct = null,
    double? Fps = null,
    double? CachePct = null,
    string Detalhe = "");

/// <summary>Uma leitura no formato exato do contrato (ordem e nomes dos campos).</summary>
public sealed class Reading
{
    [JsonPropertyName("key")] public string Key { get; set; } = "";
    [JsonPropertyName("kind")] public string Kind { get; set; } = "";
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("label")] public string Label { get; set; } = "";
    [JsonPropertyName("ts")] public long Ts { get; set; }
    [JsonPropertyName("situacao")] public string Situacao { get; set; } = "";
    [JsonPropertyName("bitrate_kbps")] public int? BitrateKbps { get; set; }
    [JsonPropertyName("lost_pct")] public double? LostPct { get; set; }
    [JsonPropertyName("congestion_pct")] public double? CongestionPct { get; set; }
    [JsonPropertyName("fps")] public double? Fps { get; set; }
    [JsonPropertyName("cache_pct")] public double? CachePct { get; set; }
    [JsonPropertyName("detalhe")] public string Detalhe { get; set; } = "";

    public static Reading From(DeviceConfig d, ReaderResult r, long ts) => new()
    {
        Key = d.Key, Kind = d.Kind, Name = d.Name, Label = d.Label, Ts = ts,
        Situacao = r.Situacao,
        BitrateKbps = r.BitrateKbps is { } b ? Math.Clamp(b, 0, 200000) : null,
        LostPct = Pct(r.LostPct, 100),
        CongestionPct = Pct(r.CongestionPct, 100),
        Fps = Pct(r.Fps, 240),
        CachePct = Pct(r.CachePct, 100),
        Detalhe = (r.Detalhe ?? "").Length > 200 ? r.Detalhe![..200] : r.Detalhe ?? "",
    };

    private static double? Pct(double? v, double max) =>
        v is { } x && !double.IsNaN(x) && !double.IsInfinity(x) ? Math.Round(Math.Clamp(x, 0, max), 2) : null;
}

public sealed class Batch
{
    [JsonPropertyName("program_version")] public string ProgramVersion { get; set; } = "";
    [JsonPropertyName("readings")] public List<Reading> Readings { get; set; } = new();
}

/// <summary>Aparelho cadastrado. Senha em texto só em memória; no disco fica protegida.</summary>
public sealed record DeviceConfig(string Key, string Kind, string Name, string Host, int Port, string Password = "", string User = "")
{
    public string Endereco => Port == Kinds.PortaPadrao(Kind) && Kind == Kinds.Blackmagic ? Host : $"{Host}:{Port}";
    public string Label => NetGuard.IsLoopback(Host) ? Environment.MachineName : Host;
}
