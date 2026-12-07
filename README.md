# Git Worktree Hub

[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-0f766e?style=flat-square)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-15803d?style=flat-square)](#arquitetura)
[![License: MIT](https://img.shields.io/badge/license-MIT-1d4ed8?style=flat-square)](./LICENSE)

Painel visual local, leve e **sem dependências externas** para organizar, inspecionar e limpar **worktrees** e **branches Git** com segurança.

Feito especialmente para quem trabalha com múltiplas tarefas em paralelo (ou usa agentes de IA que criam worktrees automaticamente) e precisa saber rapidamente **o que ainda tem alteração pendente no disco**, **quando foi o último ajuste real** e **o que já foi integrado e pode ser apagado sem medo**.

---

## Por que ele existe?

Clientes Git tradicionais mostram bem o grafo de commits, mas quase nenhum resolve o problema diário de faxinar dezenas de worktrees abertas:

- `git branch --merged` **não detecta squash-merges** (comuns em GitHub, Azure DevOps e GitLab), fazendo branches já integradas parecerem abertas.
- Worktrees paradas podem esconder **arquivos modificados ou novos sem commit** mesmo quando o último commit já foi mergeado.
- Fica difícil enxergar de relance qual pasta foi mexida hoje, qual está esquecida há semanas e quais pertencem ao mesmo card/feature.

---

## Funcionalidades

- **Alterações pendentes impossíveis de ignorar:** destaque visual e contador de arquivos *staged*, *modificados* e *untracked* por worktree, com gaveta expansível mostrando cada arquivo, data de modificação em disco, `diff --stat` e commits exclusivos.
- **Data do último ajuste real:** exibe e ordena pela data mais recente entre a última edição no disco (quando há pendências) e o último commit.
- **Detecção real de integração:** identifica **merge direto**, **cherry-pick/rebase** e **squash-merge** contra a branch base (`origin/develop`, `origin/main` ou `origin/master`).
- **Dois modos de visualização:** alterne em um clique entre **Lista** (ordenável por data, pendências, status ou nome) e **Agrupado** (por `#card`, `Releases`, `Hotfixes`, `POCs` ou prefixo de branch).
- **Exclusão segura em 2 etapas:**
  1. Remove worktree e/ou branch **localmente primeiro**, exigindo confirmação explícita quando há arquivos sem commit ou commits ainda fora da branch base.
  2. Logo após concluir a limpeza local, **pergunta automaticamente** se você também quer apagar a branch correspondente na `origin` (quando ela existir no remoto) — funciona tanto para item único quanto para limpeza em lote.
- **Multi-repositório:** troque entre repositórios no topo e descubra automaticamente projetos Git em pastas comuns da máquina (`Documents`, `Projects`, `dev`, `repos`, `workspace`, etc.).
- **Ações rápidas:** `Fetch & Prune`, abrir pasta da worktree no **Explorer** ou direto no **VS Code**, e tema **claro/escuro** adaptativo ao sistema operacional.

---

## Requisitos

- [Node.js 20+](https://nodejs.org/)
- [Git](https://git-scm.com/) disponível no `PATH`

> Nenhuma instalação de pacotes (`npm install`) é necessária — o projeto usa apenas módulos nativos do Node.js.

---

## Como usar

### 1. Clonar o repositório
```bash
git clone https://github.com/<seu-usuario>/git-worktree-hub.git
cd git-worktree-hub
```

### 2. Iniciar pelo terminal
```bash
npm start
```
O servidor sobe em `http://127.0.0.1:4321` e abre automaticamente no navegador padrão.

### 3. Instalar o comando global (recomendado)
Para poder rodar `git-worktree-hub` de qualquer pasta do terminal:
```bash
npm link
```
Depois basta executar:
```bash
# Abre com o último repositório usado (ou descobre o repositório atual)
git-worktree-hub

# Ou já abre apontando para um repositório específico
git-worktree-hub /caminho/do/repositorio
```

### 4. Duplo-clique no Windows
Execute [abrir-git-hub.bat](./abrir-git-hub.bat) (ou crie um atalho dele na Área de Trabalho). Se o painel já estiver rodando na porta `4321`, ele apenas abre uma nova aba no navegador sem duplicar processos.

### Opções da CLI

| Flag | Descrição | Padrão |
| :--- | :--- | :--- |
| `--port <num>` | Porta HTTP local | `4321` |
| `--repo <caminho>` | Define o repositório ativo ao abrir | Último salvo / diretório atual |
| `--no-open` | Inicia o servidor sem abrir o navegador automaticamente | `false` |

---

## Segurança por padrão

- **Somente loopback:** o servidor escuta exclusivamente em `127.0.0.1` (nunca exposto na rede local).
- **Proteção contra CSRF local:** toda rota mutável (`POST`/`DELETE`) exige cabeçalho dedicado `X-Requested-With: git-worktree-hub`.
- **Sem shell injection:** todos os comandos Git são executados via `execFile` com arrays de argumentos explícitos e delimitador `--`.
- **Branches e raiz protegidas:** bloqueia remoção da worktree principal e de branches base (`main`, `master`, `develop`, `dev`, `production`, `prod`) tanto localmente quanto na `origin`.
- **Trava anti-perda de dados:** exige confirmação explícita antes de descartar alterações não commitadas ou forçar exclusão de commits ainda não integrados.

---

## Arquitetura

```text
git-worktree-hub/
├── bin/cli.mjs              # Entrada CLI (--port, --repo, --no-open) e detecção de instância ativa
├── src/
│   ├── config.mjs           # Persistência local de repositórios em ~/.git-worktree-hub/config.json
│   ├── git-service.mjs      # Motor Git assíncrono (worktrees, pendências, squash-merge, exclusão)
│   └── server.mjs           # Servidor HTTP nativo + API REST JSON + arquivos estáticos
├── public/
│   ├── index.html           # Interface semântica com modais nativos <dialog>
│   ├── styles.css           # Design system leve com light-dark() e suporte a tema do sistema
│   └── app.js               # Estado, filtros, visualização Lista/Agrupado e fluxo local -> origin
├── tests/
│   └── git-service.test.mjs # Testes de integração com repositórios Git reais temporários
└── abrir-git-hub.bat        # Atalho rápido para Windows
```

---

## Testes

Os testes criam repositórios Git reais temporários (com `origin` bare, worktrees, merge direto, squash-merge e arquivos pendentes) usando o test runner nativo do Node.js:

```bash
npm test
```

---

## Licença

Distribuído sob a licença [MIT](./LICENSE).
