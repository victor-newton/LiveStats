using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace LiveStatsEncoder.Core;

public static class Secrets
{
    private static readonly byte[] Entropia = Encoding.UTF8.GetBytes("LiveStatsEncoder.v1");

    public static string Proteger(string texto)
    {
        if (string.IsNullOrEmpty(texto)) return "";
        var cru = ProtectedData.Protect(Encoding.UTF8.GetBytes(texto), Entropia, DataProtectionScope.CurrentUser);
        return Convert.ToBase64String(cru);
    }

    public static string Revelar(string? protegido)
    {
        if (string.IsNullOrEmpty(protegido)) return "";
        try
        {
            var cru = ProtectedData.Unprotect(Convert.FromBase64String(protegido), Entropia, DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(cru);
        }
        catch (Exception e) when (e is CryptographicException or FormatException) { return ""; }
    }
}

/// <summary>Configuração em memória (segredos em texto) e como fica no disco (segredos protegidos pelo DPAPI).</summary>
public sealed class AppConfig
{
    public string ServerUrl { get; set; } = "https://lives.vitex.xyz.br";
    public string Pin { get; set; } = "";
    public bool StartWithWindows { get; set; } = true;
    public bool Paused { get; set; }
    public bool AvisouBandeja { get; set; }
    public List<DeviceConfig> Devices { get; set; } = new();
}

public sealed class ConfigStore
{
    private sealed class DiscoDevice
    {
        [JsonPropertyName("key")] public string Key { get; set; } = "";
        [JsonPropertyName("kind")] public string Kind { get; set; } = "";
        [JsonPropertyName("name")] public string Name { get; set; } = "";
        [JsonPropertyName("host")] public string Host { get; set; } = "";
        [JsonPropertyName("port")] public int Port { get; set; }
        [JsonPropertyName("user")] public string User { get; set; } = "";
        [JsonPropertyName("password_dpapi")] public string PasswordDpapi { get; set; } = "";
    }

    private sealed class Disco
    {
        [JsonPropertyName("server_url")] public string ServerUrl { get; set; } = "";
        [JsonPropertyName("pin_dpapi")] public string PinDpapi { get; set; } = "";
        [JsonPropertyName("start_with_windows")] public bool StartWithWindows { get; set; } = true;
        [JsonPropertyName("paused")] public bool Paused { get; set; }
        [JsonPropertyName("avisou_bandeja")] public bool AvisouBandeja { get; set; }
        [JsonPropertyName("devices")] public List<DiscoDevice> Devices { get; set; } = new();
    }

    private static readonly JsonSerializerOptions Opcoes = new() { WriteIndented = true };

    public string Caminho { get; }

    public ConfigStore(string? caminho = null)
    {
        Caminho = caminho ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "LiveStats Encoder", "config.json");
    }

    public AppConfig Carregar()
    {
        try
        {
            if (!File.Exists(Caminho)) return new AppConfig();
            var d = JsonSerializer.Deserialize<Disco>(File.ReadAllText(Caminho, Encoding.UTF8));
            if (d == null) return new AppConfig();
            return new AppConfig
            {
                ServerUrl = string.IsNullOrWhiteSpace(d.ServerUrl) ? new AppConfig().ServerUrl : d.ServerUrl,
                Pin = Secrets.Revelar(d.PinDpapi),
                StartWithWindows = d.StartWithWindows,
                Paused = d.Paused,
                AvisouBandeja = d.AvisouBandeja,
                Devices = d.Devices.Select(x => new DeviceConfig(x.Key, x.Kind, x.Name, x.Host, x.Port, Secrets.Revelar(x.PasswordDpapi), x.User)).ToList(),
            };
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException)
        {
            return new AppConfig();
        }
    }

    public void Salvar(AppConfig c)
    {
        var d = new Disco
        {
            ServerUrl = c.ServerUrl,
            PinDpapi = Secrets.Proteger(c.Pin),
            StartWithWindows = c.StartWithWindows,
            Paused = c.Paused,
            AvisouBandeja = c.AvisouBandeja,
            Devices = c.Devices.Select(x => new DiscoDevice
            {
                Key = x.Key, Kind = x.Kind, Name = x.Name, Host = x.Host, Port = x.Port,
                User = x.User,
                PasswordDpapi = Secrets.Proteger(x.Password),
            }).ToList(),
        };
        Directory.CreateDirectory(Path.GetDirectoryName(Caminho)!);
        var tmp = Caminho + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(d, Opcoes), new UTF8Encoding(false));
        File.Move(tmp, Caminho, overwrite: true);
    }
}
