# Roteiro curto

Cerca de 10 minutos, antes de publicar qualquer Release. Leia antes [como ler os passos e o que preparar](README.md).

A ordem importa: a atualização vem primeiro, sobre a versão que você já usa, com a chave, um Termo e alguns Ditados guardados.

No primeiro Release não há o que atualizar. No lugar dos passos A1 a A4 e C1 a C4, instale do zero com o [roteiro completo](completo.md): a parte C a partir de C4, e a parte D a partir de D2. Demora mais. Se já havia uma versão lançada no aparelho, não desinstale nada aqui.

## Antes de instalar

Abra os dois links do Google que estão nas [notas de instalação](../install-notes.md), no fim da parte do Android: "desenvolvedores verificados" e "esta página do Google". Veja se as regras para instalar um APK de fora das lojas continuam como as notas dizem: elas mudam durante 2027. Se não, corrija as notas antes de publicar.

## A. Atualizar no PC

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| A1 | Nas configurações do OpenMic, anote: o final da chave, um Termo, o número de Ditados do Histórico e uma opção que você mudou | |
| A2 | Abra o instalador novo. No aviso do SmartScreen, "Mais informações" e "Executar assim mesmo" | O instalador abre, sem pedir a senha de administrador. Anote se o aviso apareceu. |
| A3 | Quando ele disser que há uma versão mais antiga, veja qual opção vem marcada e siga com "Não desinstalar" até o fim. Mande fechar o OpenMic, se ele perguntar | A opção marcada é "Não desinstalar" ("Do not uninstall", se o instalador estiver em inglês), e não "Desinstalar antes de instalar". Termina sem erro. |
| A4 | Abra o OpenMic e veja as configurações pelo ícone da bandeja | Tudo o que você anotou continua lá. |
| A5 | No Painel de Controle, em "Programas e Recursos", procure o OpenMic | O editor é "Marcio-RF", e a versão é a nova. |

## B. Ditar no PC

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| B1 | No Chrome, num campo de texto de uma página, toque em Ctrl+Win, diga uma frase e toque de novo | O menu Iniciar não abre. O texto entra no cursor, uma só vez, com pontuação. |
| B2 | No WhatsApp, na conversa com você mesmo, segure Ctrl+Win enquanto fala e solte | O texto entra no campo. |
| B3 | Copie a palavra ANTES, dite uma frase e cole | A frase entrou, e o que se cola é ANTES. |
| B4 | No Chrome, clique num campo de senha e toque em Ctrl+Win | **Ditado desativado em campo de senha**. Nada entra. |
| B5 | Desligue a rede e dite uma frase no Bloco de Notas | **Sem conexão**, com **Tentar de novo** e **Descartar**. |
| B6 | Ligue a rede, clique no mesmo lugar do Bloco de Notas e em **Tentar de novo** | O texto entra. Nada se perdeu. |

## C. Atualizar no celular

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| C1 | Nas configurações do OpenMic, anote o mesmo que em A1 | |
| C2 | Toque no APK novo e atualize. Se o Play Protect o bloquear, siga as [notas de instalação](../install-notes.md) e reative a verificação no fim | O Android atualiza, sem pedir para desinstalar. Se ele disser que há um conflito, pare: a assinatura mudou. |
| C3 | Abra o OpenMic | Abrem as configurações, e não o primeiro uso. Tudo o que você anotou continua lá. |
| C4 | Abra **Geral** | **Microfone** e **Serviço de Acessibilidade** continuam **Ligado**. |

## D. Ditar no celular

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| D1 | No WhatsApp, na conversa com você mesmo, abra o teclado, toque no FAB, fale e toque de novo | O FAB aparece acima do teclado. O texto entra no campo, uma só vez. |
| D2 | No Chrome, faça o mesmo num campo de uma página | O texto entra. |
| D3 | No Chrome, toque num campo de senha | O FAB não aparece. |
| D4 | Em modo avião, dite uma frase no WhatsApp | **Sem conexão**, com **Tentar de novo** e **Descartar**. |
| D5 | Saia do modo avião, toque no mesmo campo e em **Tentar de novo** | O texto entra, ou aparece **Texto copiado: toque e segure para colar**. Nada se perdeu. |

## E. A chave e o registro

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| E1 | No PowerShell do PC: `Select-String -Path "$env:LOCALAPPDATA\io.github.marciorf.openmic\logs\*","$env:LOCALAPPDATA\io.github.marciorf.openmic\documents\*" -Pattern "gsk_" -List` | Não mostra nada: a chave não está nos arquivos. |
| E2 | Abra `%LOCALAPPDATA%\io.github.marciorf.openmic\logs\openmic.log` no Bloco de Notas e procure uma palavra que você ditou em B1 | Não está lá. O registro tem só horas, números e erros, em inglês. |

Registre o resultado numa issue, com o [modelo](README.md#o-resultado). Se algum item da lista do [que impede a 1.0.0](README.md#o-que-impede-a-100) falhou, não publique.
