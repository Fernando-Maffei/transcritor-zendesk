# Bancada de comparação de motores de transcrição (Etapa 0)

Compara motores de transcrição com **os mesmos áudios** e mede fidelidade e consumo de recursos.
Não altera a extensão: tudo fica em `tests/asr-benchmark/`.

**Regra de decisão:** fidelidade decide (WER, omissões, palavras inventadas, termos técnicos,
mudança de sentido). A velocidade só desempata motores com fidelidade equivalente.

## Estrutura

```
tests/asr-benchmark/
├── corpus/
│   ├── corpus.csv          lista dos áudios + categoria
│   ├── audios/             os áudios (NÃO versionar: dados de clientes)
│   ├── referencias/        transcrição humana, palavra por palavra (<nome do áudio>.txt)
│   ├── termos.txt          termos técnicos cobrados no relatório
│   └── glossario-prompt.txt  glossário para o teste com initial_prompt
├── configs/motores.json    os candidatos (cada um é um comando)
├── scripts/
│   ├── medir.py            roda os motores e mede tempo, RAM, CPU e GPU
│   ├── relatorio.py        compara com as referências e gera o relatório
│   ├── metricas.py         WER, alinhamento palavra a palavra, termos
│   ├── motores/            adaptadores (faster-whisper, OpenAI, simulado)
│   ├── servidor_navegador.py  + navegador/  → mede a configuração ATUAL da extensão
│   └── importar_navegador.py
├── modelos/  ferramentas/  .venv/   (baixados; não versionar)
└── resultados/             saídas (relatorio.md, detalhes.csv, diferencas/, revisao_sentido.csv)
```

## 1. Montar o corpus

1. Coloque os áudios em `corpus/audios/`. Formatos: o que o ffmpeg ler (ogg/opus, mp3, m4a, wav…).
   Sugestão: 40–60 áudios reais, de 10 s a 3 min, com o rótulo de categoria que você escolher:
   `conversa`, `ruido`, `rapida`, `tecnico`, `nomes`, `varias-pessoas`, `pausas`,
   e alguns de **`silencio`** (só silêncio ou ruído) para medir alucinação.
2. Liste cada um em `corpus/corpus.csv`: `arquivo,categoria,descricao`.
3. Escreva a referência em `corpus/referencias/<nome>.txt`, **exatamente o que foi falado**:
   - mantenha hesitações e repetições ("é…", "tipo", "né", "aí aí");
   - não corrija concordância nem gírias;
   - números como foram falados ("três" se falou "três"; o WER trata "3" e "três" como palavras diferentes);
   - áudio sem fala: arquivo **vazio**.
   O ideal é que uma segunda pessoa revise cada referência.
4. Ajuste `corpus/termos.txt` com os termos que importam no seu suporte (variantes com `|`).

> Os áudios são de clientes: use só com autorização, mantenha-os nesta máquina e não envie
> para motores de nuvem sem autorização explícita.

## 2. Motores locais (whisper.cpp e faster-whisper)

```powershell
cd tests\asr-benchmark
python scripts\medir.py --repeticoes 3          # todos os motores "ativo": true
python scripts\medir.py --motores whispercpp-large-v3-turbo-q8_0-cpu
```

- Cada motor roda em processo separado; a medição é igual para todos.
- **RTF** = tempo de transcrição ÷ duração do áudio. A carga do modelo é medida à parte
  (no produto o modelo fica carregado entre pedidos).
- Resultados já medidos são pulados; use `--refazer` para medir de novo.
- "Saída variou entre rodadas" indica motor não determinístico (vale investigar).

## 3. Configuração atual da extensão (linha de base)

```powershell
python tests\asr-benchmark\scripts\servidor_navegador.py
```

Abra `http://127.0.0.1:8765/tests/asr-benchmark/navegador/` no Chrome, escolha o preset
**atual** (detecta WebGPU/fp16 igual à extensão), selecione os mesmos áudios e clique em
*Transcrever todos*. Baixe o .json e importe:

```powershell
python tests\asr-benchmark\scripts\importar_navegador.py "$env:USERPROFILE\Downloads\navegador-atual-....json"
```

Repita com os presets `small-webgpu-fp32` e `small-webgpu-fp16-q8`: é isso que mostra se o
**decoder q4** é o culpado pela perda de qualidade. A RAM do navegador não é medida
automaticamente (anote pelo Gerenciador de Tarefas do Chrome, Shift+Esc, se quiser).

## 4. Relatório

```powershell
python tests\asr-benchmark\scripts\relatorio.py
```

Gera `resultados/relatorio.md`. Em seguida:

1. Leia `resultados/diferencas/<motor>.md` (trocas, omitidas e **inventadas**, palavra por palavra).
2. Dê a nota de sentido em `resultados/revisao_sentido.csv` (coluna `nota_sentido`:
   0 = mesmo sentido, 1 = mudança leve, 2 = sentido alterado). Abre no Excel (separador `;`).
3. Rode o relatório de novo: as notas entram na tabela e são preservadas.

## Motores de nuvem (opcional)

Desligados por padrão. Para usar como **referência de qualidade**, com áudios autorizados:
defina `OPENAI_API_KEY` no seu terminal (nunca grave a chave no projeto) e rode
`python scripts\medir.py --motores openai-gpt-4o-transcribe --repeticoes 1`.

## Limites desta bancada

- O WER normaliza maiúsculas e pontuação; acentos contam (use `--sem-acentos` para comparar).
- GPU: memória e uso medidos da **placa inteira** (só NVIDIA), não por processo.
- Os tempos valem para a máquina onde rodou. Repita os melhores candidatos em uma máquina
  típica de atendente (ex.: Intel Iris Xe, sem GPU dedicada) antes de decidir.
- Não há binário oficial do whisper.cpp com Vulkan para Windows x64; a GPU integrada
  (Intel/AMD) exigiria compilar. A bancada mede CPU (e CUDA, se houver NVIDIA).
