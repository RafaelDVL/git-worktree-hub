<p align="center">
  <img src="./assets/icon.png" alt="Git Worktree Hub" width="96" height="96">
</p>

<h1 align="center">Git Worktree Hub</h1>

<p align="center">
  <strong>Painel visual local (zero dependências) para organizar, inspecionar e limpar worktrees e branches Git com segurança.</strong>
</p>

<p align="center">
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%3E%3D20-0f766e?style=flat-square" alt="Node.js >= 20"></a>
  <a href="#arquitetura"><img src="https://img.shields.io/badge/dependencies-0-15803d?style=flat-square" alt="Zero Dependencies"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-1d4ed8?style=flat-square" alt="License: MIT"></a>
</p>

---

## Por que o Git Worktree Hub existe?

Quando você trabalha com várias features em paralelo — ou usa agentes de código que criam *worktrees* automaticamente — é muito fácil acumular dezenas de pastas e branches abertas sem saber o que ainda tem trabalho pendente e o que já pode ir pro lixo.

Clientes Git tradicionais mostram bem o grafo de commits, mas falham na **faxina de worktrees**:

- `git branch --merged` **não detecta squash-merges** (padrão no GitHub, Azure DevOps e GitLab), fazendo branches já integradas parecerem abertas.
- Worktrees paradas podem esconder **dezenas de arquivos modificados ou novos sem commit**, mesmo quando o último commit já foi mergeado.
- É difícil enxergar de relance qual pasta foi editada hoje, qual está esquecida há semanas e quais pertencem ao mesmo card/ticket.

---

## Principais funcionalidades

| Recurso | O que faz na prática |
| :--- | :--- |
| **Pendências em destaque** | Conta arquivos *staged*, *modificados* e *untracked* por worktree, com gaveta expansível mostrando cada arquivo, data em disco, `diff --stat` e commits exclusivos. |
| **Data do último ajuste real** | Exibe e ordena pela data mais recente entre a última edição em disco (quando há pendências) e o último commit. |
| **Detecção real de integração** | Identifica **merge direto**, **cherry-pick/rebase** e **squash-merge** contra `origin/develop`, `origin/main` ou `origin/master`. |
| **Lista ⇄ Agrupado** | Alterne em um clique entre lista plana ordenável e visão agrupada por `#card`, `Releases`, `Hotfixes`, `POCs` ou prefixo de branch. |
| **Exclusão segura em 2 etapas** | Apaga worktree/branch **localmente primeiro** (com trava anti-perda para arquivos sujos e commits fora da base) e só depois pergunta se deseja apagar também na `origin`. |
| **Faxina em lote** | Seleciona com 1 clique todas as branches *limpas e já integradas* para apagar várias de uma vez, mantendo a confirmação separada para a `origin`. |
| **Multi-repositório** | Troca rápida no topo + descoberta automática de repositórios Git locais. |
| **Ações rápidas & Tema** | `Fetch & Prune`, abrir pasta no **Explorer** ou **VS Code**, e modo **claro/escuro** adaptativo ao sistema. |

### Fluxo seguro de exclusão

```mermaid
flowchart LR
  A["Selecionar worktree / branch"] --> B{"Pendências ou commits<br/>fora da base?"}
  B -- "Sim" --> C["Exige confirmação explícita<br/>do risco antes de forçar"]
  B -- "Não (pronta p/ faxina)" --> D["Apaga worktree e/ou branch local"]
  C --> D
  D --> E{"Existe também<br/>na origin?"}
  E -- "Sim" --> F["Modal pergunta:<br/>Manter ou Apagar na origin?"]
  E -- "Não" --> G["Concluído ✓"]
  F --> G
```

---

## Instalação e uso

**Requisitos:** [Node.js 20+](https://nodejs.org/) e [Git](https://git-scm.com/) no `PATH`. Nenhuma dependência npm precisa ser instalada.

```bash
git clone https://github.com/RafaelDVL/git-worktree-hub.git
cd git-worktree-hub
npm start
```

O servidor sobe em `http://127.0.0.1:4321` e abre automaticamente no navegador padrão.

### Comando global no terminal (recomendado)

```bash
npm link
```

Depois basta rodar de qualquer pasta:

```bash
git-worktree-hub                      # Abre o último repositório salvo (ou o diretório atual)
git-worktree-hub /caminho/do/repo     # Abre já apontando para um repositório específico
```

### Duplo-clique no Windows
Execute [abrir-git-hub.bat](./abrir-git-hub.bat) ou crie um atalho dele na Área de Trabalho usando o ícone `./assets/icon.ico`. Se o painel já estiver rodando na porta `4321`, ele apenas abre uma nova aba sem duplicar processos.

### Opções da CLI

| Flag | Descrição | Padrão |
| :--- | :--- | :--- |
| `--port <num>` | Porta HTTP local | `4321` |
| `--repo <caminho>` | Define o repositório ativo ao iniciar | Último salvo / diretório atual |
| `--no-open` | Inicia o servidor sem abrir o navegador | `false` |

---

## Segurança por padrão

- **Somente loopback:** escuta exclusivamente em `127.0.0.1` (nunca exposto na rede).
- **Proteção contra CSRF local:** rotas mutáveis (`POST`/`DELETE`) exigem `X-Requested-With: git-worktree-hub`.
- **Zero shell injection:** todos os comandos Git rodam via `execFile` com arrays de argumentos explícitos e delimitador `--`.
- **Branches e raiz protegidas:** bloqueia remoção da worktree principal e de branches base (`main`, `master`, `develop`, `dev`, `production`, `prod`) tanto localmente quanto na `origin`.

---

## Arquitetura

```text
git-worktree-hub/
├── assets/
│   ├── icon.png             # Ícone do app (PNG)
│   └── icon.ico             # Ícone para atalho do Windows
├── bin/cli.mjs              # CLI (--port, --repo, --no-open) e reuso de instância ativa
├── src/
│   ├── config.mjs           # Persistência local em ~/.git-worktree-hub/config.json
│   ├── git-service.mjs      # Motor Git assíncrono (worktrees, pendências, squash-merge, exclusão)
│   └── server.mjs           # Servidor HTTP nativo + API REST JSON + arquivos estáticos
├── public/
│   ├── favicon.svg          # Favicon vetorial
│   ├── index.html           # Interface semântica com modais nativos <dialog>
│   ├── styles.css           # Design system claro/escuro com light-dark()
│   └── app.js               # Estado, filtros, visualização Lista/Agrupado e fluxo local -> origin
├── tests/
│   └── git-service.test.mjs # Testes de integração com repositórios Git reais temporários
└── abrir-git-hub.bat        # Atalho rápido para Windows
```

---

## Testes

```bash
npm test
```

Os testes criam repositórios Git reais temporários (com `origin` bare, worktrees, merge direto, squash-merge e alterações pendentes) usando o `node:test` nativo.

---

## Ferramenta irmã

- [**Agent Skills Hub**](https://github.com/RafaelDVL/agent-skills-hub) — painel visual local (mesma filosofia zero dependências) para visualizar, auditar, editar e administrar **Skills, Rules e Agents** de IA.

## Licença

Distribuído sob a licença [MIT](./LICENSE).
