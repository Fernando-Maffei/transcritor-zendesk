// Conector entre a extensão "Transcritor Zendesk" e o AnyDesk instalado no Windows.
// Um programa só, sem PowerShell e sem .bat:
//
//   - Dois cliques no ConectorAnyDesk.exe: instala (ou desinstala) o conector no Chrome e no Edge
//     deste usuário do Windows. Não precisa de administrador.
//   - O Chrome abre este programa a cada "Conectar", manda {"id":"123456789"} e ele roda
//     AnyDesk.exe 123456789 com as proteções abaixo.
//
// Proteções contra o AnyDesk travar/fechar ao abrir:
//   - um pedido por vez (trava entre conectores abertos ao mesmo tempo);
//   - clique repetido no mesmo ID em poucos segundos é ignorado (não abre 2 instâncias);
//   - usa o MESMO AnyDesk que já está aberto (não mistura o padrão com um personalizado);
//   - AnyDesk sem janela: abre ele primeiro e só manda o ID com a janela de pé
//     (mandar o ID sem janela dá "Could not create window! (Error 1406)" e ele fecha);
//   - conexão fechada há pouco: espera a janela do AnyDesk voltar à tela inicial;
//   - depois de mandar o ID, vigia por alguns segundos: se o AnyDesk fechar com erro,
//     fecha a tela de erro e tenta de novo uma vez.
//
// Só usa recursos do .NET Framework 4.x que já vem no Windows (nada de .NET Core/5+).
// Compilar (no Windows, sem instalar nada):
//   C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /target:exe /r:System.Management.dll /r:System.Windows.Forms.dll ConectorAnyDesk.cs
//
// Precisa ser programa de CONSOLE (/target:exe): o Chrome abre o conector por dentro do cmd.exe,
// e o cmd não espera programas de janela; o Chrome veria o cmd fechar e diria "Native host has exited".
// A janela de console é escondida logo no início (e o Chrome já a abre oculta).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("Conector AnyDesk - Transcritor Zendesk")]
[assembly: System.Reflection.AssemblyProduct("Transcritor Zendesk")]
[assembly: System.Reflection.AssemblyVersion("1.2.0.0")]

static class Conector
{
    const string NOME_HOST = "com.transcritor.anydesk";
    const string ID_EXTENSAO = "hdlcljcngndpifmkcleaboanobalgbop";
    const string TITULO = "Conector AnyDesk - Transcritor Zendesk";
    const string VERSAO = "1.2";
    const string ORIGEM = "chrome-extension://" + ID_EXTENSAO + "/";

    const int REPETIDO_MS = 10000;     // mesmo ID dentro deste intervalo = clique repetido
    const int ESPERA_INICIO_MS = 8000; // quanto esperar o AnyDesk subir quando estava fechado
    const int ASSENTAR_MS = 9000;      // tempo para a janela voltar à tela inicial após fechar uma conexão
    const int VIGIAR_MS = 12000;       // quanto tempo o vigia olha se o AnyDesk fechou com erro
    const int ESPERA_JANELA_MS = 10000;

    static readonly string PASTA = Path.GetDirectoryName(Application.ExecutablePath);
    static readonly string PASTA_DADOS = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TranscritorZendesk");
    static readonly string LOG = Path.Combine(PASTA_DADOS, "log.txt");
    static readonly string ULTIMO = Path.Combine(PASTA_DADOS, "ultimo-pedido.txt");
    static readonly string CONFIG = Path.Combine(PASTA_DADOS, "config.txt");
    // Lugar fixo da instalação: fora do OneDrive e de pastas que o usuário costuma mover ou apagar
    static readonly string PASTA_INSTALACAO = Path.Combine(PASTA_DADOS, "conector");

    [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr janela, int modo);

    [STAThread]
    static int Main(string[] args)
    {
        // Esconde o console (aparece por um instante só nos dois cliques de instalação)
        try { var c = GetConsoleWindow(); if (c != IntPtr.Zero) ShowWindow(c, 0); } catch { }
        try
        {
            if (args.Length >= 4 && args[0] == "--vigiar")
                return Vigiar(args[1], args[2], long.Parse(args[3]));
            // O Chrome/Edge sempre passa a origem da extensão como 1º argumento. O navegador já só
            // deixa a extensão de allowed_origins chamar; conferir aqui de novo é uma segunda trava.
            if (args.Length >= 1 && args[0].StartsWith("chrome-extension://", StringComparison.OrdinalIgnoreCase))
            {
                if (!string.Equals(args[0], ORIGEM, StringComparison.OrdinalIgnoreCase))
                {
                    Registrar("Pedido recusado: origem desconhecida " + args[0]);
                    return 1;
                }
                return AtenderChrome();
            }
            // --silencioso: sem janelas (para instaladores e testes); o resultado vai para o log e o console
            silencioso = args.Any(a => a == "--silencioso");
            if (args.Length >= 1 && args[0] == "--desinstalar") { Desinstalar(true); return 0; }
            return Instalar();
        }
        catch (Exception e)
        {
            Registrar("ERRO: " + e.Message);
            return 1;
        }
    }

    // ===================== Instalação (dois cliques no .exe) =====================

    // Chrome e Edge: chaves documentadas por eles. O Opera não documenta onde procura; testado no
    // Opera GX 140 (Chromium 157) em 05/12/2026: ele lê a chave do Chrome e também a do Chromium
    // (a "Opera Software" ele NÃO lê). A do Chromium fica como reserva, caso o Opera mude.
    static readonly string[] CHAVES = {
        @"Software\Google\Chrome\NativeMessagingHosts\" + NOME_HOST,
        @"Software\Microsoft\Edge\NativeMessagingHosts\" + NOME_HOST,
        @"Software\Chromium\NativeMessagingHosts\" + NOME_HOST
    };

    static string Manifesto { get { return Path.Combine(PASTA_INSTALACAO, NOME_HOST + ".json"); } }

    static bool silencioso;

    // Mensagem para a pessoa: janela no clique duplo; no modo --silencioso, só log e console
    static DialogResult Avisar(string texto, MessageBoxButtons botoes, MessageBoxIcon icone,
        MessageBoxDefaultButton padrao = MessageBoxDefaultButton.Button1)
    {
        if (!silencioso) return MessageBox.Show(texto, TITULO, botoes, icone, padrao);
        Registrar("(silencioso) " + texto.Replace("\n", " "));
        try { Console.Error.WriteLine(texto); } catch { }
        return DialogResult.None;
    }

    static bool MesmaPasta(string a, string b)
    {
        return string.Equals(Path.GetFullPath(a).TrimEnd('\\'), Path.GetFullPath(b).TrimEnd('\\'),
            StringComparison.OrdinalIgnoreCase);
    }

    // Dois cliques em QUALQUER cópia do .exe instala (ou atualiza) em %LOCALAPPDATA%\TranscritorZendesk\conector.
    // Dois cliques no .exe que JÁ está lá pergunta se quer desinstalar.
    static int Instalar()
    {
        string atual = null;
        using (var k = Registry.CurrentUser.OpenSubKey(CHAVES[0]))
            if (k != null) atual = k.GetValue("") as string;
        bool rodandoDaInstalacao = MesmaPasta(PASTA, PASTA_INSTALACAO);

        if (!silencioso && rodandoDaInstalacao && atual != null && string.Equals(atual, Manifesto, StringComparison.OrdinalIgnoreCase)
            && File.Exists(Manifesto))
        {
            var r = Avisar("O conector já está instalado e funcionando.\n\nQuer DESINSTALAR?",
                MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2);
            if (r == DialogResult.Yes) Desinstalar(true);
            return 0;
        }

        Directory.CreateDirectory(PASTA_INSTALACAO);
        var exeInstalado = Path.Combine(PASTA_INSTALACAO, Path.GetFileName(Application.ExecutablePath));
        if (!rodandoDaInstalacao)
        {
            try { File.Copy(Application.ExecutablePath, exeInstalado, true); }
            catch (IOException)
            {
                Avisar("Não consegui atualizar o conector porque ele está em uso.\n\n" +
                    "Feche o navegador (Opera, Chrome ou Edge) e dê dois cliques de novo.", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return 1;
            }
            // Caminho do AnyDesk escrito à mão na versão antiga (ao lado do .exe): leva junto para a configuração
            var antigo = Path.Combine(PASTA, "caminho-anydesk.txt");
            if (File.Exists(antigo) && !File.Exists(CONFIG))
                try { GravarConfigPadrao(File.ReadAllText(antigo).Trim().Trim('"')); } catch { }
        }
        if (!File.Exists(CONFIG)) GravarConfigPadrao(null);

        var json = "{\n" +
            "  \"name\": \"" + NOME_HOST + "\",\n" +
            "  \"description\": \"Abre o AnyDesk conectando no ID clicado no Zendesk\",\n" +
            "  \"path\": " + Json(Path.GetFileName(exeInstalado)) + ",\n" +
            "  \"type\": \"stdio\",\n" +
            "  \"allowed_origins\": [\"" + ORIGEM + "\"]\n" +
            "}\n";
        File.WriteAllText(Manifesto, json, new UTF8Encoding(false));
        foreach (var chave in CHAVES)
            using (var k = Registry.CurrentUser.CreateSubKey(chave))
                k.SetValue("", Manifesto);
        Registrar("Instalado/atualizado (versao " + VERSAO + ") em " + PASTA_INSTALACAO);

        var exe = AcharAnyDesk();
        Avisar("Conector instalado!\n\n" +
            (exe != null ? "AnyDesk encontrado:\n" + exe + "\n\n"
                         : "Atenção: o AnyDesk não foi encontrado. Informe o caminho em:\n" + CONFIG + "\n\n") +
            "Feche e abra o navegador (Opera, Chrome ou Edge) de novo.\n\n" +
            "Ele fica em " + PASTA_INSTALACAO + " — pode apagar o arquivo que você clicou.", MessageBoxButtons.OK, exe != null ? MessageBoxIcon.Information : MessageBoxIcon.Warning);
        return 0;
    }

    static void Desinstalar(bool avisar)
    {
        foreach (var chave in CHAVES)
            try { Registry.CurrentUser.DeleteSubKeyTree(chave, false); } catch { }
        try { File.Delete(Manifesto); } catch { }
        Registrar("Desinstalado");
        if (avisar) Avisar("Conector desinstalado.\n\nSe quiser, apague também a pasta:\n" + PASTA_DADOS, MessageBoxButtons.OK, MessageBoxIcon.Information);
    }

    // ===================== Configuração (config.txt, chave=valor) =====================

    static Dictionary<string, string> config;

    static string Config(string chave)
    {
        if (config == null)
        {
            config = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            try
            {
                if (File.Exists(CONFIG))
                    foreach (var linha in File.ReadAllLines(CONFIG))
                    {
                        var l = linha.Trim();
                        if (l.Length == 0 || l.StartsWith("#")) continue;
                        var i = l.IndexOf('=');
                        if (i > 0) config[l.Substring(0, i).Trim()] = l.Substring(i + 1).Trim().Trim('"');
                    }
            }
            catch { }
        }
        string v;
        return config.TryGetValue(chave, out v) && v.Length > 0 ? v : null;
    }

    // Proteções que dependem de comportamento NÃO documentado do AnyDesk (ler o ad.trace,
    // fechar a tela de erro "--crash-handler", vigia com 2ª tentativa). Ligadas por padrão.
    static bool ProtecoesExtras
    {
        get
        {
            var v = Config("protecoes_extras");
            return v == null || !(v.Equals("nao", StringComparison.OrdinalIgnoreCase) ||
                                  v.Equals("não", StringComparison.OrdinalIgnoreCase) || v == "0");
        }
    }

    static void GravarConfigPadrao(string caminhoAnyDesk)
    {
        Directory.CreateDirectory(PASTA_DADOS);
        File.WriteAllText(CONFIG,
            "# Configuração do Conector AnyDesk (Transcritor Zendesk). Linhas com # são comentários.\r\n" +
            "\r\n" +
            "# Caminho do AnyDesk.exe, só se ele não for achado sozinho (cliente personalizado ou portátil).\r\n" +
            (caminhoAnyDesk != null ? "caminho_anydesk=" + caminhoAnyDesk + "\r\n"
                                    : "# caminho_anydesk=C:\\Program Files (x86)\\AnyDesk-xxxx\\AnyDesk-xxxx.exe\r\n") +
            "\r\n" +
            "# Proteções contra o AnyDesk fechar ao abrir (esperar a tela inicial, fechar a tela de erro e\r\n" +
            "# tentar de novo). Usam comportamento NÃO documentado do AnyDesk: se uma atualização dele\r\n" +
            "# causar problema, troque para nao.\r\n" +
            "protecoes_extras=sim\r\n",
            new UTF8Encoding(false));
        config = null;
    }

    // ===================== Pedido do Chrome =====================

    static int AtenderChrome()
    {
        var entrada = Console.OpenStandardInput();
        var saida = Console.OpenStandardOutput();
        try { return Atender(entrada, saida); }
        catch (Exception e)
        {
            // Qualquer erro volta escrito para a extensão (em vez de só "Native host has exited")
            Registrar("ERRO: " + e);
            try { Responder(saida, "{\"ok\":false,\"erro\":" + Json("Conector: " + e.Message) + "}"); } catch { }
            return 1;
        }
    }

    static int Atender(Stream entrada, Stream saida)
    {
        var msg = LerMensagem(entrada);
        if (msg == null) return 0;

        if (Campo(msg, "tipo") == "ping")
        {
            var exeAchado = AcharAnyDesk();
            Responder(saida, "{\"ok\":" + (exeAchado != null ? "true" : "false") + ",\"exe\":" + Json(exeAchado) +
                ",\"versao\":\"" + VERSAO + "\",\"pasta\":" + Json(PASTA) +
                ",\"instalado\":" + (MesmaPasta(PASTA, PASTA_INSTALACAO) ? "true" : "false") +
                ",\"protecoesExtras\":" + (ProtecoesExtras ? "true" : "false") +
                ",\"config\":" + Json(CONFIG) + ",\"log\":" + Json(LOG) + "}");
            return 0;
        }

        // Só aceita números de 9 ou 10 dígitos: nada além disso chega à linha de comando
        var id = Regex.Replace(Campo(msg, "id") ?? "", @"\D", "");
        if (!Regex.IsMatch(id, @"^\d{9,10}$"))
        {
            Registrar("ID recusado");
            Responder(saida, "{\"ok\":false,\"erro\":\"ID inválido\"}");
            return 0;
        }

        // Um pedido por vez: se dois cliques chegarem juntos, o segundo espera o primeiro terminar
        using (var trava = new Mutex(false, @"Local\TranscritorZendeskAnyDesk"))
        {
            bool travou = false;
            try { travou = trava.WaitOne(15000); } catch (AbandonedMutexException) { travou = true; }
            try
            {
                if (EhRepetido(id))
                {
                    Registrar("ID " + id + " ignorado (clique repetido)");
                    Responder(saida, "{\"ok\":true,\"repetido\":true}");
                    return 0;
                }
                var exe = AcharAnyDesk();
                if (exe == null)
                {
                    Registrar("AnyDesk nao encontrado");
                    Responder(saida, "{\"ok\":false,\"erro\":\"AnyDesk não encontrado neste computador\"}");
                    return 0;
                }
                MarcarPedido(id);
                var extras = ProtecoesExtras;
                var estado = GarantirAnyDeskAberto(exe, extras);
                if (extras)
                {
                    var espera = EsperarSessaoAssentar();
                    if (espera > 0) estado += "; esperou " + espera + " ms apos fechar conexao";
                }
                var desde = DateTime.Now.Ticks;
                // Só o ID validado (9-10 dígitos) vai na linha de comando: forma documentada "AnyDesk.exe <ID>"
                var como = IniciarSeparado("\"" + exe + "\" " + id, Path.GetDirectoryName(exe));
                if (extras)
                    IniciarSeparado("\"" + Application.ExecutablePath + "\" --vigiar \"" + exe + "\" " + id + " " + desde, PASTA, true);
                Registrar("ID " + id + " -> \"" + exe + "\" (" + como + "; AnyDesk " + estado +
                    (extras ? "" : "; protecoes extras desligadas") + ")");
                Responder(saida, "{\"ok\":true,\"exe\":" + Json(exe) + "}");
            }
            finally { if (travou) try { trava.ReleaseMutex(); } catch { } }
        }
        return 0;
    }

    static string LerMensagem(Stream entrada)
    {
        var tamanho = LerBytes(entrada, 4);
        if (tamanho == null) return null;
        int total = BitConverter.ToInt32(tamanho, 0);
        if (total <= 0 || total > 1024 * 1024) return null;
        var dados = LerBytes(entrada, total);
        return dados == null ? null : Encoding.UTF8.GetString(dados);
    }

    static byte[] LerBytes(Stream s, int n)
    {
        var buf = new byte[n];
        int lidos = 0;
        while (lidos < n)
        {
            int r = s.Read(buf, lidos, n - lidos);
            if (r <= 0) return null;
            lidos += r;
        }
        return buf;
    }

    static void Responder(Stream saida, string json)
    {
        var bytes = Encoding.UTF8.GetBytes(json);
        saida.Write(BitConverter.GetBytes(bytes.Length), 0, 4);
        saida.Write(bytes, 0, bytes.Length);
        saida.Flush();
    }

    // As mensagens são pequenas e fixas ({"id":"..."} ou {"tipo":"ping"}): basta achar o campo
    static string Campo(string json, string nome)
    {
        var m = Regex.Match(json, "\"" + nome + "\"\\s*:\\s*(\"([^\"\\\\]*)\"|(\\d+))");
        if (!m.Success) return null;
        return m.Groups[2].Success && m.Groups[1].Value.StartsWith("\"") ? m.Groups[2].Value : m.Groups[3].Value;
    }

    static string Json(string s)
    {
        if (s == null) return "null";
        var sb = new StringBuilder("\"");
        foreach (var c in s)
        {
            if (c == '"' || c == '\\') sb.Append('\\').Append(c);
            else if (c < ' ') sb.AppendFormat("\\u{0:x4}", (int)c);
            else sb.Append(c);
        }
        return sb.Append('"').ToString();
    }

    // ===================== Achar o AnyDesk =====================

    static string AcharAnyDesk()
    {
        // 1) Caminho escrito à mão (AnyDesk personalizado ou portátil): config.txt, ou o arquivo
        //    caminho-anydesk.txt ao lado do .exe (versão antiga). Só aceita um AnyDesk*.exe que existe,
        //    para a configuração não virar um jeito de rodar qualquer programa.
        try
        {
            var c = Config("caminho_anydesk");
            var arquivo = Path.Combine(PASTA, "caminho-anydesk.txt");
            if (c == null && File.Exists(arquivo)) c = File.ReadAllText(arquivo).Trim().Trim('"');
            if (c != null && c.Length > 0)
            {
                if (File.Exists(c) && EhExecutavelAnyDesk(c)) return c;
                Registrar("caminho_anydesk ignorado (nao existe ou nao e um AnyDesk*.exe): " + c);
            }
        }
        catch { }

        // 2) O AnyDesk que já está aberto. Abrir OUTRO executável (ex.: o personalizado com o
        //    padrão rodando) faz os dois brigarem e um deles fecha.
        var emUso = ProcessosDoUsuario().Select(p => p.Caminho).Where(c => c != null)
            .GroupBy(c => c, StringComparer.OrdinalIgnoreCase).OrderByDescending(g => g.Count()).FirstOrDefault();
        if (emUso != null && File.Exists(emUso.Key)) return emUso.Key;

        // 3) Programa registrado para abrir links anydesk:
        foreach (var raiz in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            try
            {
                using (var k = raiz.OpenSubKey(@"Software\Classes\anydesk\shell\open\command"))
                {
                    var cmd = k == null ? null : k.GetValue("") as string;
                    if (cmd == null) continue;
                    var m = Regex.Match(cmd, "^\\s*\"([^\"]+\\.exe)\"");
                    if (!m.Success) m = Regex.Match(cmd, @"^\s*(\S+\.exe)");
                    if (m.Success && File.Exists(m.Groups[1].Value)) return m.Groups[1].Value;
                }
            }
            catch { }
        }

        // 4) Pastas padrão de instalação
        var pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
        var pf = Environment.GetEnvironmentVariable("ProgramW6432") ?? Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        foreach (var p in new[] {
            Path.Combine(pf86, @"AnyDesk\AnyDesk.exe"), Path.Combine(pf, @"AnyDesk\AnyDesk.exe"), Path.Combine(local, @"AnyDesk\AnyDesk.exe") })
            if (File.Exists(p)) return p;

        // 5) AnyDesk personalizado: pastas "AnyDesk-xxxx" em Arquivos de Programas
        foreach (var raiz in new[] { pf86, pf }.Distinct())
        {
            try
            {
                foreach (var dir in Directory.GetDirectories(raiz, "AnyDesk*"))
                    foreach (var f in Directory.GetFiles(dir, "AnyDesk*.exe"))
                        if (EhExecutavelAnyDesk(f))
                            return f;
            }
            catch { }
        }
        return null;
    }

    // AnyDesk.exe (padrão) ou AnyDesk-<prefixo>.exe (cliente personalizado, como a documentação descreve)
    static bool EhExecutavelAnyDesk(string caminho)
    {
        return Regex.IsMatch(Path.GetFileName(caminho), @"^AnyDesk(-[A-Za-z0-9_]+)?\.exe$", RegexOptions.IgnoreCase);
    }

    // ===================== Processos e janelas do AnyDesk =====================

    class ProcAnyDesk { public int Pid; public string Caminho; public IntPtr Janela; }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(int acesso, bool herdar, int pid);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder nome, ref int tamanho);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr h);

    static string CaminhoDoProcesso(int pid)
    {
        var h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            var sb = new StringBuilder(1024);
            int n = sb.Capacity;
            return QueryFullProcessImageName(h, 0, sb, ref n) ? sb.ToString() : null;
        }
        finally { CloseHandle(h); }
    }

    // Processos do AnyDesk deste usuário (na sessão atual e com caminho legível).
    // O serviço do AnyDesk roda como SYSTEM e não entra nesta lista.
    static List<ProcAnyDesk> ProcessosDoUsuario()
    {
        var sessao = Process.GetCurrentProcess().SessionId;
        var lista = new List<ProcAnyDesk>();
        foreach (var p in Process.GetProcesses())
        {
            try
            {
                if (!p.ProcessName.StartsWith("AnyDesk", StringComparison.OrdinalIgnoreCase) || p.SessionId != sessao) continue;
                var caminho = CaminhoDoProcesso(p.Id);
                if (caminho == null) continue;
                lista.Add(new ProcAnyDesk { Pid = p.Id, Caminho = caminho, Janela = p.MainWindowHandle });
            }
            catch { }
            finally { p.Dispose(); }
        }
        return lista;
    }

    // Telas de erro do AnyDesk (processo "--crash-handler"): têm janela, mas não são o AnyDesk de pé.
    // A linha de comando só sai pelo WMI; a consulta é só nos processos chamados AnyDesk*.
    static List<KeyValuePair<int, DateTime>> TelasDeErro()
    {
        var lista = new List<KeyValuePair<int, DateTime>>();
        try
        {
            using (var busca = new ManagementObjectSearcher(
                "SELECT ProcessId, CommandLine, CreationDate FROM Win32_Process WHERE Name LIKE 'AnyDesk%'"))
            using (var resultado = busca.Get())
                foreach (ManagementObject o in resultado)
                    using (o)
                    {
                        var linha = o["CommandLine"] as string;
                        if (linha == null || linha.IndexOf("--crash-handler", StringComparison.OrdinalIgnoreCase) < 0) continue;
                        var criado = DateTime.MinValue;
                        try { criado = ManagementDateTimeConverter.ToDateTime((string)o["CreationDate"]); } catch { }
                        lista.Add(new KeyValuePair<int, DateTime>(Convert.ToInt32(o["ProcessId"]), criado));
                    }
        }
        catch { }
        return lista;
    }

    static bool JanelaAberta()
    {
        var erros = new HashSet<int>(TelasDeErro().Select(t => t.Key));
        return ProcessosDoUsuario().Any(p => p.Janela != IntPtr.Zero && !erros.Contains(p.Pid));
    }

    static void FecharTelasDeErro(IEnumerable<int> pids)
    {
        foreach (var pid in pids)
            try { using (var p = Process.GetProcessById(pid)) p.Kill(); } catch { }
    }

    // AnyDesk sem janela: abre sozinho primeiro e espera a janela aparecer.
    // Só o processo de fundo aberto (ex.: depois de um crash) não basta: o AnyDesk recebe o ID,
    // tenta criar a aba da conexão sem a janela principal e fecha (Error 1406).
    static string GarantirAnyDeskAberto(string exe, bool extras)
    {
        if (JanelaAberta()) return "ja aberto";
        if (extras)
        {
            // Fechar a tela de erro ("--crash-handler") é comportamento não documentado: só com proteções extras
            var erros = TelasDeErro().Select(t => t.Key).ToList();
            if (erros.Count > 0) { FecharTelasDeErro(erros); Thread.Sleep(800); }
        }
        IniciarSeparado("\"" + exe + "\"", Path.GetDirectoryName(exe));
        var relogio = Stopwatch.StartNew();
        while (relogio.ElapsedMilliseconds < ESPERA_INICIO_MS)
        {
            Thread.Sleep(400);
            if (JanelaAberta())
            {
                Thread.Sleep(1500); // janela apareceu; dá um respiro para conectar no serviço
                return "aberto a frio em " + relogio.ElapsedMilliseconds + " ms";
            }
        }
        return "aberto a frio, sem janela apos " + ESPERA_INICIO_MS + " ms";
    }

    // Logo depois de fechar uma conexão, a janela do AnyDesk passa alguns segundos voltando para a
    // tela inicial. Um ID novo nesse meio tempo abre outra janela que fecha com "Error 1406".
    // Lê o fim do ad.trace e, se uma conexão terminou há pouco, espera até completar ASSENTAR_MS.
    static int EsperarSessaoAssentar()
    {
        try
        {
            var appdata = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            var trace = Directory.GetDirectories(appdata, "AnyDesk*")
                .Select(d => new FileInfo(Path.Combine(d, "ad.trace"))).Where(f => f.Exists)
                .OrderByDescending(f => f.LastWriteTime).FirstOrDefault();
            if (trace == null || (DateTime.Now - trace.LastWriteTime).TotalMilliseconds > ASSENTAR_MS) return 0;

            byte[] buf;
            using (var fs = new FileStream(trace.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                var n = (int)Math.Min(fs.Length, 32 * 1024);
                fs.Seek(-n, SeekOrigin.End);
                buf = LerBytes(fs, n) ?? new byte[0];
            }
            DateTime? fim = null;
            var padrao = new Regex(@"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}).*(Session count: 0|requested a connection quit|Session stopped)");
            foreach (var l in Encoding.UTF8.GetString(buf).Split('\n'))
            {
                var m = padrao.Match(l);
                if (m.Success)
                    fim = DateTime.ParseExact(m.Groups[1].Value, "yyyy-MM-dd HH:mm:ss.fff", System.Globalization.CultureInfo.InvariantCulture);
            }
            if (fim == null) return 0;
            var falta = (int)(ASSENTAR_MS - (DateTime.Now - fim.Value).TotalMilliseconds);
            if (falta <= 0) return 0;
            falta = Math.Min(falta, ASSENTAR_MS);
            Thread.Sleep(falta);
            return falta;
        }
        catch { return 0; }
    }

    // Abre um programa totalmente separado do Chrome. Pelo WMI o processo nasce "sozinho"
    // (sem ser filho deste programa), então o Chrome não o encerra quando o conector fecha.
    static string IniciarSeparado(string linha, string pasta, bool oculto = false)
    {
        try
        {
            using (var classe = new ManagementClass("Win32_Process"))
            using (var parametros = classe.GetMethodParameters("Create"))
            {
                parametros["CommandLine"] = linha;
                parametros["CurrentDirectory"] = pasta;
                if (oculto)
                {
                    var inicio = new ManagementClass("Win32_ProcessStartup").CreateInstance();
                    inicio["ShowWindow"] = (ushort)0; // SW_HIDE: o vigia não aparece na tela
                    parametros["ProcessStartupInformation"] = inicio;
                }
                using (var r = classe.InvokeMethod("Create", parametros, null))
                {
                    var codigo = Convert.ToInt32(r["ReturnValue"]);
                    if (codigo == 0) return "wmi pid " + r["ProcessId"];
                    Registrar("WMI devolveu codigo " + codigo + ", tentando abrir direto");
                }
            }
        }
        catch (Exception e) { Registrar("WMI falhou: " + e.Message + ", tentando abrir direto"); }

        // Plano B: abre direto (pode ser encerrado junto com o conector em alguns Chromes)
        var m = Regex.Match(linha, "^\"([^\"]+)\"\\s*(.*)$");
        var info = new ProcessStartInfo(m.Groups[1].Value, m.Groups[2].Value)
        { UseShellExecute = false, WorkingDirectory = pasta, CreateNoWindow = true };
        using (var p = Process.Start(info)) return "direto pid " + p.Id;
    }

    // ===================== Clique repetido =====================

    static bool EhRepetido(string id)
    {
        try
        {
            if (!File.Exists(ULTIMO)) return false;
            var partes = File.ReadAllText(ULTIMO).Trim().Split('|');
            return partes[0] == id && (DateTime.Now - new DateTime(long.Parse(partes[1]))).TotalMilliseconds < REPETIDO_MS;
        }
        catch { return false; }
    }

    static void MarcarPedido(string id)
    {
        try { Directory.CreateDirectory(PASTA_DADOS); File.WriteAllText(ULTIMO, id + "|" + DateTime.Now.Ticks); } catch { }
    }

    // ===================== Vigia (roda separado do Chrome) =====================
    // Se o AnyDesk fechar com erro logo depois de receber o ID, fecha a tela de erro, abre o
    // AnyDesk sozinho, espera a janela aparecer e tenta o ID de novo (uma vez só).

    static int Vigiar(string exe, string id, long desde)
    {
        if (!Regex.IsMatch(id, @"^\d{9,10}$") || !File.Exists(exe)) return 1;
        var telas = EsperarErro(new DateTime(desde).AddSeconds(-1));
        if (telas.Count == 0) return 0;

        Registrar("ID " + id + " -> AnyDesk fechou com erro ao abrir; fechando a tela de erro e tentando de novo");
        FecharTelasDeErro(telas);
        Thread.Sleep(1500);

        if (!JanelaAberta())
        {
            Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = Path.GetDirectoryName(exe) }).Dispose();
            var relogio = Stopwatch.StartNew();
            while (!JanelaAberta() && relogio.ElapsedMilliseconds < ESPERA_JANELA_MS) Thread.Sleep(400);
            Thread.Sleep(2000);
        }

        var novaTentativa = DateTime.Now;
        Process.Start(new ProcessStartInfo(exe, id) { WorkingDirectory = Path.GetDirectoryName(exe) }).Dispose();
        telas = EsperarErro(novaTentativa.AddSeconds(-1));
        Registrar(telas.Count > 0
            ? "ID " + id + " -> AnyDesk fechou com erro de novo na 2a tentativa (tela de erro mantida)"
            : "ID " + id + " -> 2a tentativa abriu sem erro");
        return 0;
    }

    static List<int> EsperarErro(DateTime depois)
    {
        var relogio = Stopwatch.StartNew();
        while (relogio.ElapsedMilliseconds < VIGIAR_MS)
        {
            Thread.Sleep(600);
            var telas = TelasDeErro().Where(t => t.Value >= depois).Select(t => t.Key).ToList();
            if (telas.Count > 0) return telas;
        }
        return new List<int>();
    }

    // ===================== Log =====================

    static void Registrar(string texto)
    {
        try
        {
            Directory.CreateDirectory(PASTA_DADOS);
            var f = new FileInfo(LOG);
            if (f.Exists && f.Length > 200 * 1024) f.Delete();
            File.AppendAllText(LOG, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + texto + Environment.NewLine, Encoding.UTF8);
        }
        catch { }
    }
}
