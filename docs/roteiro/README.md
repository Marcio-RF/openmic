# Roteiro manual

O que uma pessoa confere num PC e num celular de verdade, porque os testes automáticos não alcançam.

| Roteiro | Tempo | Quando |
| --- | --- | --- |
| [Curto](curto.md) | cerca de 10 min | Antes de publicar qualquer Release |
| [Completo](completo.md) | algumas horas, em dois dias | Antes da `1.0.0`, e quando mudar o código nativo de uma área: nesse caso, só as partes dela |

No primeiro Release de todos não há versão anterior para atualizar. Cada roteiro diz o que fazer no lugar.

## Como ler os passos

- Cada passo tem um número, como B7. Use-o para anotar o resultado.
- Em negrito estão os textos do próprio OpenMic, tal como aparecem. As reticências no meio de um texto estão no lugar de uma parte que varia, como os 4 últimos caracteres da chave. Se um texto for diferente, anote.
- Entre aspas estão os textos do Windows, do Android, do instalador e de outros apps. Eles mudam com a versão do sistema.
- Um (?) marca um menu da Samsung que ninguém comparou com o celular. Anote o nome que aparece de verdade: os textos do app e as notas de instalação têm de o seguir.

## O que se testa

O que se testa é a versão lançada, com os arquivos do Release em rascunho. Ela é diferente da versão de desenvolvimento, "OpenMic Dev":

| | Versão lançada | Versão de desenvolvimento |
| --- | --- | --- |
| Nome | OpenMic | OpenMic Dev |
| Dados e chave | Os seus | Separados: não passam de uma para a outra |
| Diagnóstico | Não tem | No PC, **Diagnóstico** no menu da bandeja. No celular, um segundo ícone |
| Registro no PC | `%LOCALAPPDATA%\io.github.marciorf.openmic\logs\openmic.log` | O mesmo caminho, com `.dev` no fim do nome da pasta do app |
| Iniciar com o Windows | Ligado por padrão | Desligado por padrão |

- No PC, só um dos dois fica aberto de cada vez. Se o "OpenMic Dev" estiver aberto, abrir o OpenMic só mostra as configurações do outro. Saia antes pelo menu da bandeja, em **Sair**.
- No celular, os dois podem estar instalados, mas desligue o Serviço de Acessibilidade do "OpenMic Dev". Com os dois ligados, podem aparecer dois FABs.

## Antes de começar

1. Baixe os arquivos pelo navegador, na página do Release em rascunho. Ela só abre com a conta do GitHub de quem mantém o projeto. No PC, um instalador que não veio do navegador pode não mostrar o aviso do SmartScreen.
2. No celular, baixe o APK pelo navegador ou abra-o em "Meus Arquivos". Não instale por cabo: por cabo, o Android não mostra o bloqueio do Play Protect nem as configurações restritas.
3. Tenha a sua Chave Groq à mão. O FAB e o atalho gravam de verdade e gastam o limite da sua conta, que é o mesmo para o PC e o celular. Se aparecer **Limite da Groq atingido**, continue mais tarde.
4. Dite só frases inventadas, em conversas com você mesmo.

## O resultado

Abra uma issue com o título `Roteiro curto: v0.0.0` ou `Roteiro completo: v0.0.0`, com a versão certa, e cole este texto. O repositório é público: não ponha a chave, textos seus, capturas de conversas nem nomes de bancos.

```markdown
- Data:
- Versão:
- Roteiro: curto / completo / completo, só as partes ...
- PC: Windows ... (versão e compilação, de `winver`)
- Celular: modelo, Android ..., One UI ..., atualização de segurança de ...
- Instalação: por cima da versão ... / do zero / primeiro Release

## Não bateu certo

| Passo | O que aconteceu |
| --- | --- |
|  |  |

## Não foi conferido

| Passo | Por quê |
| --- | --- |
|  |  |

## Nomes de menus diferentes

| Passo | O nome no aparelho |
| --- | --- |
|  |  |

## O que impede a 1.0.0

- [ ] Nenhuma fala perdida
- [ ] Nenhum texto no campo errado
- [ ] Nenhum Ditado em campo de senha
- [ ] Chave não exposta
- [ ] Limpeza dentro dos critérios (só no roteiro completo)
- [ ] Ativação e inserção sem falhas no Chrome e no WhatsApp
- [ ] A atualização não apagou dados

## Conclusão

Pode ser publicado / não pode, por causa de:
```

A versão ainda não aparece no app. No Windows, ela está na lista de aplicativos instalados. No Android, no fim da página "Informações do app".

## O que impede a `1.0.0`

Qualquer um destes, em qualquer passo:

1. Fala perdida: o Ditado falhou, e não sobrou nem o texto nem o áudio para tentar de novo.
2. Texto no campo errado.
3. Ditado em campo de senha.
4. Chave exposta: inteira na tela depois de salva, num arquivo ou no registro.
5. Limpeza abaixo dos critérios: mudou o sentido de uma pergunta, de um pedido ou de um número; menos de 90% de fidelidade no resto; ou mais de 2 segundos em mais de 5% das falas de até 30 segundos.
6. Falha de ativação ou de inserção no Chrome ou no WhatsApp.
7. Atualização que apaga dados.

Um item que ninguém conferiu também não está cumprido.

Não impede: em outro app, um texto que não entra no campo mas vai para a área de transferência, com aviso. Anote o app, para entrar nas limitações do [README](../../README.md).

Um Release `0.x` também não deve sair com um destes problemas. Se sair, diga-o nas notas.
