# Assistente de Suporte

Extensão de navegador para o atendimento no Zendesk: transcreve áudios, encontra IDs do AnyDesk
no texto e nas imagens do ticket, guarda as conexões de cada ticket e salva notas internas.
O botão **Conectar** abre o AnyDesk direto no ID, por meio de um pequeno conector para Windows.

Funciona no **Opera**, **Chrome** e **Edge** (Windows).

## Baixar

**[⬇ Baixar a versão mais recente](https://github.com/Fernando-Maffei/transcritor-zendesk/releases/latest/download/AssistenteSuporte.zip)**

O link acima sempre baixa a última versão. As anteriores ficam em
[Releases](https://github.com/Fernando-Maffei/transcritor-zendesk/releases).

## Instalar

1. Extraia o zip e mova a pasta para `C:\AssistenteSuporte`.
2. Abra o **`COMO-INSTALAR.html`** que vem dentro do pacote e siga os passos: carregar a extensão
   no navegador e instalar o conector do AnyDesk. Leva uns 5 minutos.

Para atualizar, baixe pelo mesmo link, substitua os arquivos de `C:\AssistenteSuporte` e clique em
**Recarregar** na página de extensões do navegador.

Cada release informa o SHA-256 do zip. Para conferir o arquivo baixado no PowerShell:

```powershell
Get-FileHash -Algorithm SHA256 "$env:USERPROFILE\Downloads\AssistenteSuporte.zip"
```

## Para quem mexe no código

| Pasta / arquivo | O que é |
|---|---|
| `manifest.json`, `*.js`, `*.html`, `icones/`, `lib/` | A extensão (Manifest V3) |
| `conector-anydesk/` | Conector do Windows (C#, .NET Framework 4.x). `compilar.bat` gera o `.exe` sem instalar nada |
| `distribuicao/` | `empacotar.ps1` gera o pacote da release; `guia-instalacao.html` vira o `COMO-INSTALAR.html` |
| `tests/asr-benchmark/` | Bancada que compara motores de transcrição (WER, palavras omitidas e inventadas, termos técnicos) |

Gerar o pacote a partir de um commit (cópia limpa, sem mudanças locais não gravadas):

```powershell
git archive HEAD -o "$env:TEMP\limpo.zip"; Expand-Archive "$env:TEMP\limpo.zip" "$env:TEMP\limpo" -Force
powershell -ExecutionPolicy Bypass -File "$env:TEMP\limpo\distribuicao\empacotar.ps1"
```

O zip sai em `dist\` dessa cópia. Na release, o arquivo vai com o nome fixo `AssistenteSuporte.zip`,
para o link de download acima continuar valendo.
