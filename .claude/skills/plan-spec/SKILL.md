---
name: plan-spec
description: "Plan the execution of a spec: the steps, the issues of each step and the prompts ready to paste."
disable-model-invocation: true
---

Faça o plano de execução de uma spec. Só planeje: não implemente, não crie branches e não altere issues. O Marcio executa cada passo.

## Argumentos

`$ARGUMENTS` traz o número da spec e, opcionalmente, notas em texto livre: `/plan-spec 19 o Android SDK está em C:\Android\Sdk`.

- **Spec:** o primeiro número. Sem número, pergunte qual é antes de ler qualquer coisa.
- **Notas:** o resto do texto. Vão para a seção CONTEXTO dos prompts.

No texto abaixo, `#NNN` é o número da spec.

## LEIA ANTES

- A spec, todas as sub-issues com comentários, labels e bloqueios, e os ADRs e docs que elas citam. Se a spec ainda não tiver sub-issues, pare e diga ao Marcio para rodar /to-tickets primeiro.
- CLAUDE.md, GLOSSARY.md e docs/agents/issue-tracker.md.
- O estado real: origin/main, PRs abertos, worktrees e issues já fechadas. Se algo tiver de ser resolvido antes de começar, é o passo 1.
- O código que os tickets tocam, para saber quais mexem nos mesmos arquivos, contratos ou configurações.

## DECIDA

- Separe cada issue em: agente, humana (ready-for-human), decisão ou protótipo, e bloqueada por algo de fora.
- Use o menor número de execuções. Se um só /implement-spec servir, devolva um só prompt.
- Divida apenas com motivo: uma etapa do Marcio no meio, uma dependência externa, uma mudança difícil de reverter que mereça PR próprio, ou trabalho demais para ele rever num só PR. Diga o motivo.
- Com mais de um PR, um só aberto de cada vez: o passo seguinte começa depois do merge do anterior, a partir do origin/main atualizado.
- Use /implement quando sobrar um só ticket pronto ou um ticket precisar de execução isolada.
- Tickets que mexem nos mesmos arquivos rodam um depois do outro. Se o paralelo valer a pena mesmo assim, diga no prompt como conciliar, com os arquivos em causa pelo nome.
- Para cada ticket, confira se cada porta que ele usa tem adaptador em cada plataforma. Se faltar, diga qual ticket o cria.
- Ponha cedo as tarefas do Marcio que demoram ou desbloqueiam outras, e diga o que ele pode fazer enquanto os agentes trabalham.
- O que só se verifica num aparelho (atalho, microfone, Acessibilidade, inserção em outros apps, instalação) é um passo do Marcio, com o que testar e o resultado esperado. Diga se é antes do push ou depois do merge.
- Se ele tiver de aprovar telas, textos ou prompts da Limpeza, mostre-os antes do push, com os arquivos ou o comando para conferir localmente. Só o que não se vê sem o PR fica para a revisão do PR.
- Sugira /improve-codebase-architecture no ponto que achar melhor: no fim da spec, ou no meio se ela for grande. Diga em que área focar e por quê. Nunca com um PR da spec aberto.

## DEVOLVA, em pt-BR simples, porque o Marcio não entende muito de Git

1. Resumo: quantas execuções, quantos PRs e o que depende dele.
2. Uma tabela com cada issue, o tipo, o passo em que entra e o que a bloqueia.
3. Os passos numerados, na ordem em que ele os executa. Em cada um: o que faz, onde (sessão nova ou a mesma), o que precisa ter pronto e como sabe que terminou.
   - Issue humana: explique para que serve, o passo a passo com os endereços, o que entregar e onde guardar. Se um agente puder preparar ou conferir parte, dê também o prompt dessa conversa.
   - Decisão ou protótipo: a pergunta em aberto, a sua recomendação e a skill a usar.
   - Execução por agente: o prompt completo num bloco de código, pronto para colar, sem nada por preencher.
4. O fecho: como confirmar que a spec acabou, o que fechar e qual é o próximo trabalho segundo as issues abertas, com as perguntas que ele deixa para decidir antes.

Não invente: se faltar informação, diga o que falta. Se um ticket contradisser a spec, um ADR ou o código, avise antes do plano.

## CADA PROMPT DE /implement-spec TEM ESTAS SEÇÕES, adaptadas à spec

Escreva os prompts falando como o Marcio, na primeira pessoa ("a minha decisão", "é meu").

### ESCOPO

- As issues a fazer e as que não se toca, com o motivo.

### ORDEM

- Branch de integração a partir do origin/main atualizado.
- A ordem exata, com o que roda em paralelo, cada ticket no seu worktree e branch.
- Implementadores em Opus, no máximo 3 em paralelo. O prompt diz o que um worktree novo precisa antes de começar (dependências a instalar, arquivos locais a copiar).
- O prompt de cada implementador diz:
  - A linha de coautoria é a do lembrete de atribuição da própria sessão.
  - O primeiro build Rust começa em segundo plano logo após `pnpm install`. Depois, `check:rust` é o único comando Rust, exceto para ver um teste falhar.
  - O app só abre pelo `dev-check`.
  - Escrever arquivos numa chamada e rodar as verificações lentas em outra. Commit encadeado: `<verificações> && git commit`.
  - Os itens das retros anteriores que tocam o ticket.

### CONTEXTO

- As notas dos argumentos, e só fatos que os agentes não encontram nas issues: onde estão dados e ferramentas fora do repositório, decisões recentes do Marcio, armadilhas que você encontrou. Omita a seção se não houver.
- Se a spec cita protótipos (branches `prototype/...`): são referência de comportamento e de layout, e o código deles não é reaproveitado.
- O repositório é público: chaves, keystore e áudios ou textos pessoais nunca entram em commit, issue ou PR.

### NÃO PERDER TRABALHO

- Os arquivos em que os tickets paralelos se cruzam e como conciliar.
- Nunca resolver um conflito escolhendo um lado inteiro.
- Merge com `git merge -m`, já com a atribuição. Depois, turbo com `--continue` e os testes, mesmo sem conflito no git.
- Uma conferência concreta, depois de integrar, de que nada dos dois branches se perdeu.
- Só apagar um worktree com os commits já no branch de integração e, se for de um ticket, com a retro feita.

### TESTES E PUSH

- Nenhum push nem PR até o fim, nem draft, mesmo que a skill o sugira, subagentes incluídos. Commits e merges entre branches são só locais.
- Com o PR aberto, nenhum push sem o Marcio pedir. Juntar as correções e fazer um só push quando ele disser que não há mais nada a mudar.
- Durante o trabalho, só os testes dos pacotes tocados. A suíte completa (`pnpm check`, ou o comando que o repositório tiver) roda uma vez, no fim, depois das correções do code review, da retro e de atualizar com o origin/main.
- O relatório de cada implementador diz, para cada teste, se a asserção foi vista falhando. Para as outras, quebrar a regra uma vez e dizer o que falhou. Lotes servem para casos em tabela.
- Se um ticket mexe em `models.v1.json` ou nos prompts da Limpeza: rodar também o comando da Limpeza, com a chave Groq do Marcio, e colar o resumo no PR. Se o comando ainda não existir, dizer isso no PR.
- Se o CI existir e falhar: ler os logs de todos os jobs que falharam, corrigir tudo localmente e fazer um só push. Se a falha não tiver relação com o código, reexecutar só os jobs que falharam, uma vez.

### RETROS

- Cada implementador faz a retro do próprio ticket na mesma sessão em que o implementou. Logo depois de o ticket ser integrado, o orquestrador retoma esse mesmo subagente com SendMessage, sem abrir um novo. Ele lê e segue .claude/skills/retro/SKILL.md (a skill não pode ser chamada pela ferramenta Skill) e guarda os candidatos num arquivo fora do repositório, sem editar o projeto.
- Depois do code review e das correções, o orquestrador junta tudo numa só lista, sem repetições nem complicações desnecessárias, com uma recomendação para cada item, e espera a decisão do Marcio.
- Os aprovados entram num único commit, no mesmo branch: "chore: environment fixes from the #NNN retro".

### FECHO, por esta ordem

1. Code review do branch de integração e correções.
2. Lista das retros e a decisão do Marcio.
3. Commit único das retros.
4. Se o Marcio tiver de aprovar telas, textos ou prompts, ou testar num aparelho antes do push, entregar-lhe isso agora e aplicar as correções.
5. Atualizar com o origin/main e rodar a suíte completa.
6. Um só push e um só PR, já pronto para revisão, com "Closes" para cada issue feita. Só fecha a spec se não sobrar nenhuma sub-issue aberta. O corpo lista o que foi aplicado e recusado das retros e o que falta testar em aparelho.
7. Não fazer o merge: é do Marcio.

## CADA PROMPT DE /implement TEM O MESMO FLUXO, sem orquestração

- Um branch novo a partir do origin/main atualizado e só a issue indicada.
- As mesmas regras de testes e push e o mesmo fecho.
- A retro é feita na própria sessão, depois do code review, lendo .claude/skills/retro/SKILL.md. Mostra os candidatos, espera a decisão do Marcio e aplica os aprovados num commit separado, no mesmo branch e PR.
