using System.Net;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text;

namespace LiveStatsEncoder.Core;

/// <summary>Conexão TCP estabelecida de um processo (lida da tabela do Windows, sem administrador).</summary>
public readonly record struct ConexaoTcp(int Pid, IPEndPoint Remoto);

public static class TabelaTcp
{
    [DllImport("iphlpapi.dll", SetLastError = true)]
    private static extern int GetExtendedTcpTable(IntPtr tabela, ref int tamanho, bool ordenar, int af, int classe, int reservado);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(int acesso, bool herda, int pid);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder nome, ref int tam);

    private const int TCP_TABLE_OWNER_PID_ALL = 5, AF_INET = 2, AF_INET6 = 23, ESTABELECIDA = 5;

    /// <summary>Conexões IPv4 e IPv6 ESTABLISHED de todos os processos (equivale ao Get-NetTCPConnection).</summary>
    public static List<ConexaoTcp> Estabelecidas()
    {
        var lista = new List<ConexaoTcp>();
        var v4 = Ler(AF_INET); if (v4 != null) lista.AddRange(AnalisarV4(v4));
        var v6 = Ler(AF_INET6); if (v6 != null) lista.AddRange(AnalisarV6(v6));
        return lista;
    }

    private static byte[]? Ler(int af)
    {
        int tam = 0;
        GetExtendedTcpTable(IntPtr.Zero, ref tam, false, af, TCP_TABLE_OWNER_PID_ALL, 0);
        for (var tentativa = 0; tentativa < 5; tentativa++)
        {
            var buf = Marshal.AllocHGlobal(tam);
            try
            {
                var r = GetExtendedTcpTable(buf, ref tam, false, af, TCP_TABLE_OWNER_PID_ALL, 0);
                if (r == 122) { tam += 4096; continue; } // ERROR_INSUFFICIENT_BUFFER: a tabela cresceu
                if (r != 0) return null;
                var bytes = new byte[tam]; Marshal.Copy(buf, bytes, 0, tam); return bytes;
            }
            finally { Marshal.FreeHGlobal(buf); }
        }
        return null;
    }

    private static ushort Porta(byte[] b, int o) => (ushort)((b[o] << 8) | b[o + 1]); // a porta vem em ordem de rede

    /// <summary>MIB_TCPTABLE_OWNER_PID: n, depois linhas de 24 bytes (estado, local addr/port, remoto addr/port, pid).</summary>
    public static List<ConexaoTcp> AnalisarV4(byte[] t)
    {
        var l = new List<ConexaoTcp>(); var n = BitConverter.ToInt32(t, 0);
        for (var i = 0; i < n && 4 + (i + 1) * 24 <= t.Length; i++)
        {
            var o = 4 + i * 24;
            if (BitConverter.ToInt32(t, o) != ESTABELECIDA) continue;
            l.Add(new ConexaoTcp(BitConverter.ToInt32(t, o + 20), new IPEndPoint(new IPAddress(t.AsSpan(o + 12, 4)), Porta(t, o + 16))));
        }
        return l;
    }

    /// <summary>MIB_TCP6TABLE_OWNER_PID: n, depois linhas de 56 bytes (local addr16/escopo/porta, remoto addr16/escopo/porta, estado, pid).
    /// O escopo é descartado: o endpoint sai normalizado como ip:porta.</summary>
    public static List<ConexaoTcp> AnalisarV6(byte[] t)
    {
        var l = new List<ConexaoTcp>(); var n = BitConverter.ToInt32(t, 0);
        for (var i = 0; i < n && 4 + (i + 1) * 56 <= t.Length; i++)
        {
            var o = 4 + i * 56;
            if (BitConverter.ToInt32(t, o + 48) != ESTABELECIDA) continue;
            l.Add(new ConexaoTcp(BitConverter.ToInt32(t, o + 52), new IPEndPoint(new IPAddress(t.AsSpan(o + 24, 16)), Porta(t, o + 44))));
        }
        return l;
    }

    /// <summary>Caminho do executável de um processo, ou null se o Windows não deixar ler.</summary>
    public static string? Caminho(int pid)
    {
        var h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            var sb = new StringBuilder(1024); var t = sb.Capacity;
            return QueryFullProcessImageName(h, 0, sb, ref t) ? sb.ToString() : null;
        }
        finally { CloseHandle(h); }
    }
}

public enum Opiniao { SemOpiniao, Ok, Interrompido }

/// <summary>
/// Detecta a queda do envio do vMix olhando as conexões TCP dos processos da pasta de instalação do vMix
/// (RTMP 1935 / RTMPS 443). Só opina quando o programa roda no mesmo PC do vMix e depois de aprender uma conexão estável.
/// Sem conexão TCP (ex.: SRT/UDP) nunca opina: vale só a API. Os destinos nunca são registrados nem enviados ao servidor.
/// </summary>
public sealed class VmixConexoes
{
    private readonly Func<string?> _pasta;
    private readonly Func<List<ConexaoTcp>> _tabela;
    private readonly Func<int, string?> _caminho;
    private readonly Func<long> _agoraMs;
    private readonly long _estabilizaMs;
    private readonly bool _ignorarLoopback;
    // contagem de conexões por PORTA remota: o IP muda quando o vMix reconecta (o YouTube troca o IP de borda por DNS)
    private Dictionary<int, int> _aprendidas = new();
    private Dictionary<int, int> _candidatas = new();
    private readonly long _debounceMs;
    private long _faltaDesde = -1;
    private long _candidataDesde;
    private bool _interrompido;
    private string? _pastaCache; private long _pastaEm = -1;

    public VmixConexoes(Func<string?>? pastaVmix = null, TimeSpan? estabilizacao = null, bool ignorarLoopback = true, Func<long>? agoraMs = null,
        Func<List<ConexaoTcp>>? tabela = null, Func<int, string?>? caminho = null, TimeSpan? debounce = null)
    {
        var sw = System.Diagnostics.Stopwatch.StartNew();
        _agoraMs = agoraMs ?? (() => sw.ElapsedMilliseconds);
        _pasta = pastaVmix ?? DescobrirPasta;
        _tabela = tabela ?? TabelaTcp.Estabelecidas; _caminho = caminho ?? TabelaTcp.Caminho;
        _debounceMs = (long)(debounce ?? TimeSpan.FromSeconds(6)).TotalMilliseconds;
        _estabilizaMs = (long)(estabilizacao ?? TimeSpan.FromSeconds(5)).TotalMilliseconds;
        _ignorarLoopback = ignorarLoopback;
    }

    /// <summary>Pasta de instalação: diretório do executável de qualquer processo vMix* (vMix64, vMix...).</summary>
    public static string? DescobrirPasta()
    {
        foreach (var p in System.Diagnostics.Process.GetProcesses())
        {
            try
            {
                if (!p.ProcessName.StartsWith("vMix", StringComparison.OrdinalIgnoreCase)) continue;
                var c = TabelaTcp.Caminho(p.Id);
                if (c != null) return Path.GetDirectoryName(c);
            }
            catch (Exception) { }
            finally { p.Dispose(); }
        }
        return null;
    }

    public static bool EhEstePc(string host)
    {
        if (NetGuard.IsLoopback(host)) return true;
        if (!IPAddress.TryParse(host, out var ip)) return false;
        try
        {
            return NetworkInterface.GetAllNetworkInterfaces()
                .SelectMany(n => n.GetIPProperties().UnicastAddresses).Any(a => a.Address.Equals(ip));
        }
        catch (Exception) { return false; }
    }

    public void Reiniciar() { _aprendidas = new(); _candidatas = new(); _candidataDesde = 0; _interrompido = false; _faltaDesde = -1; }

    /// <param name="apiTransmitindo">o que a API do vMix disse nesta leitura</param>
    public Opiniao Avaliar(string host, bool apiTransmitindo)
    {
        if (!apiTransmitindo || !EhEstePc(host)) { Reiniciar(); return Opiniao.SemOpiniao; }
        var atual = ConexoesDoVmix();
        if (atual == null) { Reiniciar(); return Opiniao.SemOpiniao; }
        var agora = _agoraMs();

        var igual = Iguais(atual, _candidatas);
        if (!igual) { _candidatas = atual; _candidataDesde = agora; }
        var estavel = igual && atual.Count > 0 && agora - _candidataDesde >= _estabilizaMs;

        if (_aprendidas.Count == 0)
        {   // aprende: o mesmo conjunto não vazio, estável por alguns segundos
            if (estavel) _aprendidas = new Dictionary<int, int>(atual);
            return _aprendidas.Count == 0 ? Opiniao.SemOpiniao : Opiniao.Ok;
        }
        // novo destino adicionado: o conjunto estável passou a ter MAIS conexões numa porta
        if (estavel) foreach (var (porta, n) in atual) if (n > _aprendidas.GetValueOrDefault(porta)) _aprendidas[porta] = n;

        var faltando = _aprendidas.Any(x => atual.GetValueOrDefault(x.Key) < x.Value);
        if (!faltando) { _faltaDesde = -1; _interrompido = false; return Opiniao.Ok; } // voltou: na hora
        if (_faltaDesde < 0) _faltaDesde = agora;
        if (agora - _faltaDesde >= _debounceMs) _interrompido = true;                   // só depois de 6 s seguidos
        return _interrompido ? Opiniao.Interrompido : Opiniao.Ok;
    }

    private static bool Iguais(Dictionary<int, int> a, Dictionary<int, int> b) =>
        a.Count == b.Count && a.All(x => b.TryGetValue(x.Key, out var n) && n == x.Value);

    private Dictionary<int, int>? ConexoesDoVmix()
    {
        var agora = _agoraMs();
        if (_pastaEm < 0 || agora - _pastaEm > 30_000 || _pastaCache == null && agora - _pastaEm > 5_000)
        { _pastaCache = _pasta(); _pastaEm = agora; }
        if (string.IsNullOrEmpty(_pastaCache)) return null;
        var raiz = Path.GetFullPath(_pastaCache).TrimEnd('\\') + "\\";
        var caminhos = new Dictionary<int, bool>();
        var r = new Dictionary<int, int>();
        foreach (var c in _tabela())
        {
            var ip = c.Remoto.Address;
            if (ip.Equals(IPAddress.Any) || ip.Equals(IPAddress.IPv6Any)) continue;
            if (ip.IsIPv6LinkLocal) continue;                                  // fe80::/10 nunca é destino de transmissão
            if (_ignorarLoopback && IPAddress.IsLoopback(ip)) continue;      // 127/8 e ::1
            if (!caminhos.TryGetValue(c.Pid, out var dentro))
            {
                var p = _caminho(c.Pid);
                dentro = p != null && p.StartsWith(raiz, StringComparison.OrdinalIgnoreCase);
                caminhos[c.Pid] = dentro;
            }
            if (dentro) r[c.Remoto.Port] = r.GetValueOrDefault(c.Remoto.Port) + 1;
        }
        return r;
    }
}
