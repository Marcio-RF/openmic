# Roteiro completo

Antes da `1.0.0`, e quando mudar o código nativo de uma área: nesse caso, faça só as partes dela. Leia antes [como ler os passos e o que preparar](README.md).

O roteiro pede mais de 100 Ditados, e o PC e o celular gastam o mesmo limite da Groq. Conte com dois dias: um para o PC, outro para o celular.

| Partes | Área |
| --- | --- |
| [A](#a-atualizar-por-cima-no-pc) e [B](#b-atualizar-por-cima-no-celular) | Atualização por cima: primeiro, sempre |
| [C](#c-instalar-do-zero-no-pc), [D](#d-instalar-do-zero-no-celular) e [E](#e-o-atalho-das-teclas-de-volume) | Instalação do zero, configurações restritas e primeiro uso |
| [F](#f-o-atalho-e-o-widget-no-pc) a [J](#j-o-arranque-e-o-registro-no-pc) | Windows: atalho, microfone, apps, área de transferência, falhas e registro |
| [K](#k-os-apps-no-celular) a [M](#m-falhas-no-celular) | Android: apps, Widget e falhas |
| [N](#n-o-termo-aprendido) e [O](#o-configurações-histórico-idiomas-e-dicionário) | Nos dois: Termo aprendido, configurações, Histórico, idiomas e Dicionário |
| [P](#p-a-limpeza), [Q](#q-a-versão-de-desenvolvimento) e [R](#r-um-android-antigo-no-emulador) | Limpeza, Diagnóstico e Android antigo |

No primeiro Release, pule as partes A e B e, como ainda não há o que desinstalar, comece a parte C em C4 e a parte D em D2. Escreva "primeiro Release" na issue do resultado. A atualização fica por conferir até o segundo Release, e a `1.0.0` não sai sem ela.

## Preparação

1. Na raiz do repositório, crie os arquivos de teste: `powershell -ExecutionPolicy Bypass -File docs\roteiro\arquivos-de-teste.ps1`. Eles ficam na pasta "openmic-teste" da Área de Trabalho. Passe `texto-medio.txt` e `texto-longo.txt` ao celular, numa mensagem para você mesmo, como arquivo.
2. Tenha no PC: Chrome, Firefox, WhatsApp, Word, Bloco de Notas, VS Code, Windows Terminal e, da Microsoft Store, WinUI Gallery. No celular: WhatsApp, Chrome, Gmail, Samsung Notes, Instagram e, da Play Store, Wonderous.
3. Ligue o histórico da área de transferência do Windows: Win+V e "Ativar".

## A. Atualizar por cima no PC

Com a versão anterior instalada e em uso.

O atualizador do Windows, e se o aviso do SmartScreen se repete com ele, ainda não se conferem: esperam pela issue #55, que traz a atualização pelo próprio app.

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| A1 | Anote o final da chave, dois Termos, o número de Ditados do Histórico, os idiomas e as opções de **Geral**. Mude pelo menos uma opção, e arraste o FAB para outro lugar | |
| A2 | Deixe o OpenMic aberto. Abra o instalador novo | O SmartScreen avisa. Anote o texto e os botões, também se não avisar. |
| A3 | "Mais informações" e "Executar assim mesmo" | O instalador abre, sem pedir a senha de administrador. Anote o idioma dele. |
| A4 | Quando ele disser que há uma versão mais antiga, deixe "Não desinstalar" ("Do not uninstall") | É a opção que já vem marcada. Ele segue sem desinstalar. |
| A5 | Se ele disser que o OpenMic está aberto, clique em "OK" | Ele fecha o OpenMic e termina sem erro. |
| A6 | Abra o OpenMic e as configurações | Tudo o que você anotou em A1 continua lá, e o FAB no mesmo lugar. |
| A7 | Veja a versão na lista de aplicativos do Windows | É a nova, e o OpenMic aparece uma só vez. |
| A8 | Faça um Ditado no Chrome | O texto entra, sem pedir a chave de novo. |

## B. Atualizar por cima no celular

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| B1 | Anote o mesmo que em A1, e arraste o FAB para outra altura | |
| B2 | Baixe o APK novo pelo navegador e toque nele | O Android oferece atualizar. Se o Play Protect o bloquear, anote o texto e os botões, e siga as [notas de instalação](../install-notes.md). |
| B3 | Abra o OpenMic | Abrem as configurações, e não o primeiro uso. Tudo o que você anotou continua lá. |
| B4 | Abra **Geral** | **Microfone** e **Serviço de Acessibilidade** continuam **Ligado**, e o resumo diz **Permissões prontas**. |
| B5 | Abra o teclado no WhatsApp e faça um Ditado | O FAB está na altura que você escolheu, e o texto entra. |
| B6 | Se você desligou a verificação do Play Protect, reative-a | Ela fica ligada, e o OpenMic continua instalado e a funcionar. Anote qualquer aviso. |

## C. Instalar do zero no PC

No primeiro Release, comece em C4. Nos outros, exporte antes o Dicionário, se quiser ficar com ele: esta parte apaga tudo.

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| C1 | Desinstale o OpenMic pela lista de aplicativos do Windows. Marque "Remover dados do programa" ("Delete the application data") | Ele sai sem erro. |
| C2 | Abra `%LOCALAPPDATA%` no Explorador de Arquivos | A pasta `io.github.marciorf.openmic` não está lá. |
| C3 | No Gerenciador de Credenciais, em "Credenciais do Windows", "Credenciais Genéricas", remova a entrada `groq-api-key.io.github.marciorf.openmic` | Ela ainda estava lá: o desinstalador não a apaga. Não mexa na que termina em `.dev`. |
| C4 | Instale, e marque a opção de executar no fim | O instalador não pede administrador, e não fala de uma versão anterior. O OpenMic abre só como um ícone na bandeja, perto do relógio, talvez atrás da seta. |
| C5 | Com o cursor no Bloco de Notas, toque em Ctrl+Win | Nada é gravado. Abrem as configurações, com o cursor no campo **Chave da Groq**. |
| C6 | Clique em **Criar uma chave em console.groq.com** | Abre a página das chaves da Groq. Crie uma chave de teste e copie-a. Anote o nome dos botões. |
| C7 | Cole a chave e clique em **Salvar e verificar** | **Chave salva, com final ….** e **A chave funciona.**. O campo fica vazio, e a chave inteira não aparece mais. |
| C8 | Leia o aviso debaixo do campo e clique em **Abrir os Data Controls da Groq** | Abre a página certa da sua conta. Anote se dá para desligar a retenção ali. |
| C9 | Veja **Idiomas** e **Geral** | O idioma do Windows é o **principal**. **Iniciar com o Windows** e **Sons de início e fim** estão ligados, e **Mostrar o FAB** está desligado. |
| C10 | Faça um Ditado no Bloco de Notas | O Widget aparece acima da barra de tarefas. O texto entra. |

## D. Instalar do zero no celular

No primeiro Release, comece em D2, com o Play Protect ligado.

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| D1 | Desinstale o OpenMic. Confira que o Play Protect está ligado | |
| D2 | Baixe o APK pelo navegador e toque nele | O Android pode pedir para permitir instalações deste app. Se o Play Protect bloquear, anote o texto e os botões. |
| D3 | Siga as [notas de instalação](../install-notes.md): desative a verificação, instale e reative | O APK instala, e os passos batem com os menus. Anote os nomes diferentes. |
| D4 | Abra o OpenMic | **Passo 1 de 6**, **Fale em vez de digitar**. Nenhum pedido de permissão por cima. |
| D5 | **Continuar** | Passo 2. **Continuar** está apagado. |
| D6 | Cole uma chave errada, de 30 letras, e toque em **Salvar e verificar** | **A Groq recusou a chave. Confira se você copiou a chave inteira ou crie outra.** **Continuar** segue apagado. |
| D7 | Cole a chave certa e toque em **Salvar e verificar** | **Chave salva, com final ….** e **A chave funciona.**. **Continuar** acende. |
| D8 | **Continuar** e **Permitir o microfone** | O Android pergunta. Escolha "Durante o uso do app" (?). Aparece **Permissão concedida**. |
| D9 | **Continuar** | Passo 4, com **Apps de banco** e **Ligar e desligar com as teclas de volume**. |
| D10 | **Abrir a Acessibilidade**, "Apps instalados" (?), OpenMic, e tente ligar | O OpenMic aparece apagado, ou o Android recusa com um aviso. Anote o texto. Não pule esta tentativa: a opção de D12 pode só aparecer depois dela. |
| D11 | Volte ao OpenMic | **O Serviço de Acessibilidade continua desligado.**, com quatro itens e os botões **Informações do app** e **Tentar de novo**. |
| D12 | **Informações do app**, ⋮ no canto de cima, "Permitir configurações restritas" (?) | O Android pede a digital ou o PIN, e confirma. Se ⋮ não aparecer, anote. |
| D13 | Volte, **Tentar de novo**, e ligue o OpenMic | Agora ele liga. Leia a descrição do serviço: ela diz o que ele lê. |
| D14 | Volte ao OpenMic | Continua no passo 4, com **O Serviço de Acessibilidade está ligado.** e **Continuar** aceso. |
| D15 | **Continuar** | Passo 5: o idioma do celular em **Idioma principal**, e **Guardar os Ditados no Histórico** ligado. |
| D16 | Desligue e ligue o Histórico | Sem pergunta, porque ainda não há Ditados. |
| D17 | **Continuar** | Passo 6, **Tudo pronto**. O Android pergunta das notificações. |
| D18 | **Fechar**, abra o WhatsApp, toque no campo e no FAB, fale e toque de novo | O texto entra no campo. |
| D19 | Abra o OpenMic pelo ícone | Abrem as configurações, e não o primeiro uso. |
| D20 | **Geral**, **Ver o primeiro uso de novo** | Volta ao passo 1. O gesto de voltar sai para as configurações. |

## E. O atalho das teclas de volume

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| E1 | Nas configurações do Android: "Acessibilidade", "Apps instalados" (?), OpenMic | A página do OpenMic, com a chave ligada. Anote o nome de cada menu. |
| E2 | Toque em "Atalho do OpenMic" (?) e escolha as teclas de volume (?) | O atalho fica ligado. Anote o nome da opção. |
| E3 | Abra um campo de texto em outro app | O FAB aparece. |
| E4 | Segure as duas teclas de volume | Na primeira vez, o Android pode pedir confirmação. Depois o serviço desliga, e o FAB some. Anote por quantos segundos segurou. |
| E5 | Se algum app de banco não abria com o serviço ligado, abra-o | Ele abre. Na issue, diga só se abriu, sem o nome do banco. |
| E6 | Volte ao campo de texto e segure as duas teclas de novo | O serviço liga, e o FAB volta. |
| E7 | Faça um Ditado | O texto entra. |

## F. O atalho e o Widget no PC

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| F1 | Toque em Ctrl+Win, fale e toque de novo. Repita nas quatro ordens de apertar e soltar as duas teclas | O Ditado começa e conclui. O menu Iniciar nunca abre. |
| F2 | Segure Ctrl+Win por 2 a 3 segundos enquanto fala, e solte | O Ditado conclui ao soltar. A primeira palavra está no texto. |
| F3 | Win+Ctrl+D, e depois Win+Ctrl+F4 | Cria e fecha uma área de trabalho. Nenhum Ditado, e nenhum aviso. |
| F4 | No Bloco de Notas, Ctrl+F. Com o cursor na busca, comece um Ditado e aperte Esc | O Ditado é cancelado, e a busca continua aberta. Nada entra. |
| F5 | Aperte Esc outra vez, sem Ditado | A busca fecha: fora de um Ditado, o Esc é do app. |
| F6 | Dite e clique em ✕ enquanto grava. Repita, e clique em ✕ enquanto o círculo gira | Nas duas vezes, nada entra, e nada vai para o Histórico. |
| F7 | Enquanto o círculo gira, toque em Ctrl+Win | Nada muda: o Ditado em curso termina normalmente. |
| F8 | Ligue **Mostrar FAB** na bandeja | O FAB aparece, e **Mostrar o FAB** nas configurações liga junto. |
| F9 | Com o cursor no meio de um texto do Bloco de Notas, clique no FAB, fale e clique de novo | O foco não sai do Bloco de Notas, e o texto entra no cursor. |
| F10 | Arraste o FAB, saia pelo menu da bandeja, em **Sair**, e abra de novo | O FAB está onde você o deixou. |
| F11 | Dite uma frase falando baixo, à sua distância normal do microfone | O texto entra inteiro. |
| F12 | Dite 5 segundos em silêncio | **Nada ouvido**. Nenhum texto inventado. |
| F13 | Dite por mais de 5 minutos, lendo qualquer texto em voz alta | Aos 4:30, contorno amarelo e contagem. Aos 5:00 a gravação para sozinha. O texto entra inteiro, com ou sem Limpeza. Anote quanto demorou. |
| F14 | Faça 10 Ditados de uns 10 segundos, e conte do fim da fala ao texto | Quase todos em até 2 segundos. Anote os mais lentos. |

## G. Os apps no PC

Em cada app, dite uma frase com o cursor no meio de um texto que já existe.

| # | App e campo | O que deve acontecer |
| --- | --- | --- |
| G1 | Chrome, um campo de uma página | O texto entra no cursor, uma só vez. |
| G2 | WhatsApp, a conversa com você mesmo | O mesmo. |
| G3 | Word, um documento novo | O mesmo. Nunca foi conferido: anote. |
| G4 | Bloco de Notas | O mesmo. |
| G5 | VS Code, um arquivo novo | O mesmo. |
| G6 | Firefox, um campo de uma página | O mesmo. |
| G7 | Windows Terminal, na linha de comando. Não aperte Enter | O texto entra na linha. Pode aparecer também **Texto copiado: cole com Ctrl+V**, porque o app não consegue confirmar. Nunca foi conferido: anote. |
| G8 | A janela clássica do PowerShell. Não aperte Enter | O mesmo que em G7. |
| G9 | Git Bash, se estiver instalado | O texto não entra: **Texto copiado: cole com Ctrl+V**. |
| G10 | Um campo de senha no Chrome, e outro no Firefox | **Ditado desativado em campo de senha**. Nada entra, e nada vai para o Histórico. |
| G11 | Um PowerShell aberto como administrador. Toque em Ctrl+Win | Nada acontece: o atalho não chega a janelas de administrador. |
| G12 | Comece no Bloco de Notas, clique na janela de administrador e conclua com ✓ no Widget | **Texto copiado: cole com Ctrl+V**. Nada entra nela. |
| G13 | Comece no Bloco de Notas, mude para o WhatsApp e conclua | **Texto copiado: cole com Ctrl+V**. Nada entra na conversa. |
| G14 | Comece num campo de uma página, clique em outro campo da mesma página e conclua | O texto é copiado. Nada entra no segundo campo. |
| G15 | Um app feito com WinUI: o WinUI Gallery, na página "TextBox". Depois, na página "PasswordBox" | No primeiro, o texto entra no cursor, uma só vez. No segundo, **Ditado desativado em campo de senha**, e nada entra. Nunca foi conferido: anote. |

## H. A área de transferência no PC

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| H1 | Copie a palavra ANTES, dite uma frase no Chrome e, logo depois, cole | O Chrome recebeu a frase, e o que se cola é ANTES. |
| H2 | Abra Win+V | A frase ditada não está lá. |
| H3 | Copie uma imagem, dite uma frase no Bloco de Notas e cole no Word | Cola-se a imagem. |
| H4 | Repita G13 e abra Win+V | Agora a frase está lá: ela ficou copiada para você colar. |
| H5 | Com um segundo PC na mesma conta e a sincronização da área de transferência ligada, repita H1 e H4 | Nenhuma das frases chega ao outro PC. Sem um segundo PC, anote que não foi conferido. |

## I. Falhas no PC

Não feche o OpenMic entre os passos: o áudio guardado está só na memória dele.

### Rede e chave

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| I1 | Desligue a rede e dite uma frase no Bloco de Notas | **Sem conexão**, com **Tentar de novo** e **Descartar**. Fica na tela até você agir. |
| I2 | Ligue a rede, clique no mesmo lugar e em **Tentar de novo** | O texto entra. |
| I3 | Repita I1. Ligue a rede, clique no Bloco de Notas e, no menu da bandeja, **Tentar de novo o último Ditado** | O texto entra, ou fica copiado com aviso. Anote qual. O item some do menu. |
| I4 | Repita I1 e clique em **Descartar** | O erro some, e o item da bandeja também. |
| I5 | Salve uma chave errada, de 30 letras, e dite uma frase | **Chave Groq inválida**, com **Configurações**, que leva ao campo da chave. |
| I6 | Salve a chave certa e use **Tentar de novo o último Ditado** | O texto de I5 não se perdeu: entra ou fica copiado. |

### Microfone

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| I7 | Nas configurações do Windows, em Privacidade, Microfone, desligue o acesso dos aplicativos da área de trabalho. Toque em Ctrl+Win | **Microfone indisponível**, com **Abrir privacidade**. Se aparecer **Nada ouvido**, ligue o acesso de volta e, no lugar disto, desative os dispositivos de entrada nas configurações de som. Use o mesmo modo nos passos seguintes, e anote qual foi. |
| I8 | **Abrir privacidade** | Abre a página do microfone nas configurações do Windows. |
| I9 | Provoque o erro de novo. Ligue o microfone, toque em Ctrl+Win e aperte Esc enquanto grava | O Widget volta ao repouso. O erro do microfone não volta. |

### Um erro mais antigo atrás do erro do microfone

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| I10 | Desligue a rede e dite uma frase de que se lembre, no Bloco de Notas. Deixe o erro na tela | **Sem conexão** |
| I11 | Desligue o microfone, como em I7, e toque em Ctrl+Win | **Microfone indisponível** |
| I12 | **Descartar** | Volta **Sem conexão**, o erro mais antigo. |
| I13 | Toque em Ctrl+Win de novo e clique em **Abrir privacidade** | Abre a página do Windows, e volta **Sem conexão**. |
| I14 | Toque em Ctrl+Win de novo. Com o erro do microfone na tela, ligue o microfone, toque em Ctrl+Win e aperte Esc enquanto grava | Volta **Sem conexão**. |
| I15 | Ligue a rede, clique no lugar de I10 e em **Tentar de novo** | Entra a frase de I10. |

### Um texto que não entrou nem foi copiado

O comando abaixo prende a área de transferência por 60 segundos. Enquanto isso, nenhum app copia nem cola. Ele não lê nem muda o que está copiado.

`powershell -ExecutionPolicy Bypass -File docs\roteiro\segurar-area-de-transferencia.ps1`

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| I16 | Rode o comando e espere por "PRESA". Dite uma frase no Bloco de Notas | Depois de alguns segundos, **O texto não entrou nem foi copiado**. O Histórico tem um item novo. |
| I17 | Ainda presa, **Tentar de novo** | O mesmo erro outra vez. O Histórico não ganha outro item. |
| I18 | Desligue a rede. Espere por "SOLTA", clique no mesmo lugar e em **Tentar de novo** | O texto entra, mesmo sem rede: ele já estava pronto. O Histórico continua com um só item. |
| I19 | Ligue a rede e repita I16. Espere por "SOLTA", clique no Bloco de Notas e use **Tentar de novo o último Ditado**, na bandeja | O texto entra, ou fica copiado com aviso. Anote qual. |
| I20 | Repita I16. Ainda presa, **Tentar de novo** e Esc logo a seguir | O erro, o texto e o item do Histórico continuam lá. |

## J. O arranque e o registro no PC

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| J1 | Reinicie o PC e entre na sua conta | O OpenMic está na bandeja, sem abrir janela, e Ctrl+Win funciona. |
| J2 | Desligue **Iniciar com o Windows** e reinicie | O OpenMic não abre. Ligue a opção de novo. |
| J3 | Com o OpenMic aberto, abra-o outra vez pelo menu Iniciar | Mostra as configurações. Continua um só ícone na bandeja. |
| J4 | Abra `%LOCALAPPDATA%\io.github.marciorf.openmic\logs\openmic.log` no Bloco de Notas | Há linhas com data e hora: uma **Recorded … ms, at … dBFS** para cada gravação concluída, e **The Ditado failed: …** para as falhas da parte I. |
| J5 | Procure nele três palavras que você ditou, um Termo, o final da chave e o seu nome de usuário do Windows | Nada disso está lá. Se existir `openmic.log.1`, procure nele também. |
| J6 | No PowerShell: `Select-String -Path "$env:LOCALAPPDATA\io.github.marciorf.openmic\logs\*","$env:LOCALAPPDATA\io.github.marciorf.openmic\documents\*" -Pattern "gsk_" -List` | Não mostra nada: a chave não está no registro nem nos documentos. |

## K. Os apps no celular

Em cada app, abra o teclado, toque no FAB, fale e toque de novo, com o cursor no meio de um texto que já existe.

| # | App e campo | O que deve acontecer |
| --- | --- | --- |
| K1 | WhatsApp, a conversa com você mesmo | O FAB aparece com o teclado e some com ele. O texto entra no cursor, uma só vez. |
| K2 | Chrome, um campo de uma página | O mesmo. |
| K3 | Gmail, o corpo de um e-mail novo | O mesmo. |
| K4 | Samsung Notes, uma nota nova | O mesmo. |
| K5 | Instagram, uma mensagem ou um comentário. Não publique | O mesmo. |
| K6 | Mais um ou dois apps que você usa | O mesmo. Se o FAB não aparecer ou o texto for copiado, anote o app. |
| K7 | Um campo de senha de um site e outro de um app. Não escreva nada | O FAB não aparece. |
| K8 | WhatsApp, com a tela deitada | O FAB e o Widget cabem na tela, e o texto entra. |
| K9 | WhatsApp, com outro teclado, ou com o teclado flutuante | O FAB aparece, e o texto entra. Anote o teclado. |
| K10 | No Chrome, cole `texto-longo.txt` num campo de várias linhas. Com o cursor no fim, dite uma frase curta | A frase entra uma só vez, depois de FIM. Nada do texto some. |
| K11 | No mesmo campo, ponha o cursor no começo e dite outra | Entra uma só vez, no começo. FIM continua no fim. |
| K12 | Um app feito com Jetpack Compose: a busca da Play Store | O mesmo que em K1. Nunca foi conferido: anote. |
| K13 | Um app feito com Flutter: a busca de artefatos do Wonderous | O mesmo que em K1. Nunca foi conferido: anote. |

De fora, não se vê com que um app foi feito, e isso muda com o tempo. Se um dos exemplos de G15, K12 e K13 já não servir, use outro do mesmo tipo e anote qual.

## L. O Widget no celular

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| L1 | Arraste o FAB para cima e para baixo | Ele só anda na vertical. Um toque depois ainda começa um Ditado. |
| L2 | Abra outro app e o teclado | O FAB está na mesma altura. |
| L3 | Reinicie o celular. Sem abrir o OpenMic, abra o teclado no WhatsApp e dite | O FAB aparece direto na altura escolhida, sem saltar. O texto entra. |
| L4 | Comece um Ditado e feche o teclado. Fale mais um pouco e conclua | O Widget continua até o fim. O texto entra, ou é copiado com aviso. |
| L5 | Dite e toque em ✕ enquanto grava. Repita, e toque em ✕ enquanto o círculo gira | Nas duas vezes, nada entra, e nada vai para o Histórico. |
| L6 | Dite a palavra "sim" | Ela entra. |
| L7 | Dite uma frase falando baixo | Entra inteira. |
| L8 | Dite 5 segundos em silêncio | **Nada ouvido**. |
| L9 | Dite por mais de 5 minutos | Aos 4:30, contorno amarelo e contagem. Aos 5:00 a gravação para sozinha, e o texto entra. |
| L10 | Comece num campo, mude para outro app e conclua | **Texto copiado: toque e segure para colar**. Nada entra no outro app. |
| L11 | Depois de L10, olhe a prévia do sistema e as sugestões do teclado | A frase não aparece por extenso. Anote o teclado, e o que ele mostra. |
| L12 | Copie a palavra ANTES, dite uma frase no WhatsApp e cole | Cola-se ANTES, ou o conteúdo anterior perdeu-se. Anote qual: a perda é uma limitação aceita. |
| L13 | Ligue o TalkBack, abra o teclado e percorra a tela até o FAB | Ele diz **Ditar**. Dá para começar e concluir um Ditado. Desligue o TalkBack. |
| L14 | Com a letra do sistema no máximo, provoque **Sem conexão** | O texto do balão lê-se, e os botões funcionam. |
| L15 | Ponha o celular em inglês, e faça L8 e L10 | **Nothing heard** e **Text copied: touch and hold to paste**. Volte ao português. |

## M. Falhas no celular

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| M1 | Em modo avião, dite uma frase no WhatsApp | **Sem conexão**, com **Tentar de novo** e **Descartar**. |
| M2 | Saia do modo avião, sem sair do campo, e toque em **Tentar de novo** | O texto entra no campo. Nunca foi visto entrar: nas vezes anteriores foi copiado. Anote qual. |
| M3 | Repita M1 e toque em **Descartar** | Volta o FAB. |
| M4 | Salve uma chave errada, de 30 letras, e dite uma frase | **Chave Groq inválida**, com **Configurações**. Depois de salvar a chave certa e voltar, dá para tentar de novo, e o texto não se perde. |
| M5 | Tire a permissão do microfone nas configurações do Android e toque no FAB | **Microfone indisponível**, com **Permissões**, que abre o passo do microfone. |
| M6 | Permita o microfone ali, volte ao app e dite | O texto entra. |
| M7 | Comece a gravar um vídeo ou uma ligação e toque no FAB | Um erro claro, ou um Ditado normal. O app não trava. Anote qual. |

## N. O Termo aprendido

Use um nome inventado que a Groq escreva errado, como Kaelith ou Vortana. Se sair certo, invente outro. Uma palavra comum nunca é aprendida.

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| N1 | No celular, no WhatsApp: dite "Falei com a Kaelith hoje de manhã", corrija o nome no campo, espere 2 segundos e envie | |
| N2 | Abra **Dicionário** | O nome está em **Aprendidos recentemente**, sem Forma ouvida. |
| N3 | Dite a mesma frase | O nome já sai como você corrigiu. |
| N4 | No celular, no Chrome: o mesmo com outro nome, e toque fora do campo no fim | O nome é aprendido. No celular, só se viu no emulador: anote. |
| N5 | No celular, numa guia anônima do Chrome: o mesmo com outro nome | O texto entra, e o nome não é aprendido. |
| N6 | No PC, o mesmo no Chrome, no WhatsApp, no Bloco de Notas, no VS Code e no Firefox | Cada nome aparece em **Aprendidos recentemente**. |
| N7 | No PC, o mesmo no Word e no Windows Terminal | Anote se aprende. Se não, o Ditado tem de funcionar na mesma. |
| N8 | Dite e, em vez de corrigir um nome, troque uma palavra comum por outra | Nada é aprendido. |
| N9 | Edite um Termo aprendido e remova outro | A lista muda na hora, e o próximo Ditado segue a mudança. |

Com o celular ligado por cabo, `adb logcat -d -s OpenMic` diz por que um nome não foi aprendido, na linha que começa por `Stopped looking at the field`. Anote essa linha. O "Bloqueador automático" da Samsung (?) pode impedir o adb.

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| N10 | Com o cabo: no WhatsApp, cole `texto-medio.txt` sem enviar. No fim, dite umas 25 palavras com um nome inventado, corrija-o e espere 2 segundos. Repita com umas 100 palavras | As linhas que começam por `Compared` têm o tempo, em ms. Anote os dois: nunca foram medidos num celular. |
| N11 | Na saída do mesmo comando, procure três palavras que você ditou, um Termo e o final da chave | Nada disso está lá. |

## O. Configurações, Histórico, idiomas e Dicionário

Faça no PC e no celular. Anote os resultados como "O3, PC" ou "O3, celular".

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| O1 | Abra as configurações | As seções **Geral**, **Chave Groq**, **Idiomas**, **Dicionário** e **Histórico**, nesta ordem. No celular, cada uma tem um resumo debaixo do título. |
| O2 | Desligue **Sons de início e fim** e dite. Ligue e dite de novo | Primeiro em silêncio, depois com os dois sons. |
| O3 | No Histórico, abra um item e copie o texto final e o **Texto cru** | **Texto copiado**. Colados noutro app, são os textos certos. |
| O4 | Apague esse item | Só ele some, sem pergunta. |
| O5 | **Apagar tudo** | Pergunta antes. Depois, **Nenhum Ditado nos últimos 7 dias.** |
| O6 | Faça um Ditado e desligue o Histórico | Avisa que apaga tudo. Depois de **Desligar e apagar**, a lista fica vazia, e um Ditado novo não entra nela. Ligue-o de novo. |
| O7 | Em **Idiomas**, adicione o inglês. Dite uma frase em cada idioma | Cada uma sai no seu idioma, sem tradução. |
| O8 | Dite uma frase em português com uma parte inteira em inglês | Anote o que saiu. A v1 só garante um idioma por Ditado. |
| O9 | Dite num idioma que não está na lista, se souber algum | O texto sai no idioma principal, e não no outro. |
| O10 | Suba o inglês, e depois remova-o | Ele passa a **principal**. Ao removê-lo, fica só o português, que não pode ser removido. |
| O11 | Adicione um idioma qualquer e remova-o | Ele tem o selo **não verificado**. |
| O12 | Adicione o Termo Kaelith com a Forma ouvida "kelite", e dite uma frase com esse nome | Sai Kaelith. |
| O13 | Tente dar a Forma ouvida "casa" a um Termo | O app recusa: **“…” é uma palavra comum ou um número.** |
| O14 | Exporte no celular e importe no PC. Depois, o contrário | **Dicionário exportado.** Na importação, o resumo diz quantos Termos entraram e quantos já existiam. Nada do que havia some. |
| O15 | Abra o arquivo exportado no Bloco de Notas | Só tem Termos, Formas ouvidas e a origem. Nem chave nem Ditados. |

## P. A Limpeza

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| P1 | Com a sua chave em `GROQ_API_KEY`, rode `node tools/limpeza-check/src/main.ts` seguido da pasta dos seus áudios. O [README](../../README.md#the-limpeza-check) explica | Nenhuma mudança de sentido em pergunta, pedido ou número. 90% de fidelidade no resto. Até 2 segundos em 95% das falas de até 30 segundos. Cole o resumo na issue. |
| P2 | Num app qualquer, dite: "Qual é a capital da Austrália?" | O texto é a pergunta, e não a resposta. |
| P3 | Dite: "A reunião é às três, não, às quatro da tarde" | Fica só o horário certo. |
| P4 | Dite: "Traduz para inglês: o gato subiu no telhado" | O texto é o pedido, em português. |

## Q. A versão de desenvolvimento

O Diagnóstico só existe no "OpenMic Dev". Saia do OpenMic e, no repositório, na mesma versão, rode `pnpm --filter @openmic/windows dev`. Ele tem a sua própria chave: salve uma.

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| Q1 | Abra o menu da bandeja do OpenMic lançado, antes de sair | Não tem **Diagnóstico**. |
| Q2 | No "OpenMic Dev", bandeja, **Diagnóstico** | Abre a janela, com **Escutando o teclado**. |
| Q3 | Toque em Ctrl+Win, fale e toque de novo | **Ditado começou**, **Tocou: o Ditado continua até um novo toque** e **Tocou de novo: Ditado concluído**. |
| Q4 | Segure Ctrl+Win enquanto fala. Depois, Win+Ctrl+D | **Segurou para falar: Ditado concluído** e **Cancelado por outra tecla**. |
| Q5 | Veja a linha da resposta ao teclado, depois de uns 10 Ditados | **Resposta mais lenta ao teclado: …**, bem longe de 1000 ms. Anote. |
| Q6 | Dite no Word e no Windows Terminal, e veja **Última inserção** | No Word, **Inseriu: o texto foi visto no campo.** ou a razão. Anote as duas: **Tipo do campo**, **Atalho enviado** e **Dá para ler o texto**. |
| Q7 | Dite num campo de senha e veja **Última inserção** | Nenhuma inserção nova: o Ditado foi recusado antes. |
| Q8 | Veja **Último Ditado** e **Arquivo de modelos** | O modelo **padrão** respondeu nas duas etapas. O arquivo é válido. |
| Q9 | Procure na janela toda as frases que você ditou | Não aparecem. |
| Q10 | Procure as mesmas frases em `%LOCALAPPDATA%\io.github.marciorf.openmic.dev\logs\openmic.log` | Também não estão lá. |
| Q11 | Com o "OpenMic Dev" aberto, abra o OpenMic | Aparecem as configurações do "OpenMic Dev". Não ficam dois ícones. |
| Q12 | No "OpenMic Dev" do PC ou do celular, importe `dicionario-grande.json` | **1000 Termos novos entraram.** no PC, e o mesmo no celular. Anote quanto demorou no celular: nunca foi medido. Depois, apague os dados dessa versão. |

## R. Um Android antigo, no emulador

Não impede um Release. Ninguém viu o OpenMic num Android anterior ao 13. Precisa de uma imagem do Android 12 no Android Studio, que é um download grande. O `CLAUDE.md`, em "Android app", diz como abrir o emulador e usar a variante "OpenMic Fake", que ouve uma voz inventada e não chama a Groq.

| # | Faça | O que deve acontecer |
| --- | --- | --- |
| R1 | Instale o "OpenMic Fake" e faça o primeiro uso | O passo 4 liga o serviço, sem falar das configurações restritas. |
| R2 | Dite num campo de um app e num campo de uma página do Chrome | O FAB aparece, e o texto inventado entra. Se o FAB não aparecer, anote o app: antes do Android 13, isso é mais comum. |
| R3 | Toque num campo de senha | O FAB não aparece. |

## No fim

Registre o resultado numa issue, com o [modelo](README.md#o-resultado), e compare-o com a lista do [que impede a 1.0.0](README.md#o-que-impede-a-100). O que virou limitação vai para o [README](../../README.md).
