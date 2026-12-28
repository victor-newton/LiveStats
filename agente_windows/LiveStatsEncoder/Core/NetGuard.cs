using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;

namespace LiveStatsEncoder.Core;

public static class NetGuard
{
    /// <summary>Valida IP e porta de um aparelho. Retorna null se estiver tudo certo, ou a mensagem para o usuário.</summary>
    public static string? Validar(string host, string portaTexto)
    {
        var e = ValidarIp(host);
        if (e != null) return e;
        if (!int.TryParse(portaTexto?.Trim(), out var p) || p < 1 || p > 65535)
            return "Porta inválida: use um número de 1 a 65535.";
        return null;
    }

    public static string? ValidarIp(string? host)
    {
        host = (host ?? "").Trim();
        if (host.Length == 0) return "Informe o IP do aparelho.";
        if (host.Equals("localhost", StringComparison.OrdinalIgnoreCase)) return null;
        if (host == "::1") return null;
        var partes = host.Split('.');
        if (partes.Length != 4 && host.All(c => char.IsDigit(c) || c == '.'))
            return "IP incompleto: faltam números (exemplo 192.168.1.21).";
        if (partes.Length != 4 || partes.Any(p => p.Length == 0 || p.Length > 3 || !p.All(char.IsDigit) || int.Parse(p) > 255))
            return "IP inválido: use quatro números de 0 a 255 (exemplo 192.168.1.21).";
        return IsPrivateHost(host) ? null
            : "Só são aceitos IPs da rede local (192.168.x.x, 10.x.x.x, 172.16 a 31.x.x) ou localhost.";
    }

    public static bool IsLoopback(string host) =>
        host.Equals("localhost", StringComparison.OrdinalIgnoreCase) || host == "::1" || host.StartsWith("127.");

    /// <summary>10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, ::1 e localhost.</summary>
    public static bool IsPrivateHost(string? host)
    {
        host = (host ?? "").Trim();
        if (host.Equals("localhost", StringComparison.OrdinalIgnoreCase)) return true;
        if (!IPAddress.TryParse(host, out var ip)) return false;
        if (ip.AddressFamily == AddressFamily.InterNetworkV6) return IPAddress.IsLoopback(ip);
        if (ip.AddressFamily != AddressFamily.InterNetwork) return false;
        var b = ip.GetAddressBytes();
        return b[0] == 10 || b[0] == 127
            || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)
            || (b[0] == 192 && b[1] == 168)
            || (b[0] == 169 && b[1] == 254);
    }

    /// <summary>Chave estável do aparelho (8..64 [A-Za-z0-9_-]); gerada uma vez por cadastro.</summary>
    public static string NovaKey()
    {
        const string alfabeto = "abcdefghijklmnopqrstuvwxyz0123456789";
        var s = new char[16];
        for (var i = 0; i < s.Length; i++) s[i] = alfabeto[RandomNumberGenerator.GetInt32(alfabeto.Length)];
        return new string(s);
    }
}
