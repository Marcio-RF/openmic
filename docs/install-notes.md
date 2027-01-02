## Install OpenMic

*Português: as mesmas instruções estão mais abaixo, em "Instalar o OpenMic".*

OpenMic is a free dictation app for Windows and Android. You need your own Groq key, which is free to create: [how to create it](https://github.com/Marcio-RF/openmic#create-your-groq-key). Your audio and your text go to Groq with that key: [what Groq does with them](https://github.com/Marcio-RF/openmic#what-groq-does-with-your-audio-and-text).

The files are under "Assets", at the end of this page. Download them only from here.

### Windows

For Windows 10 (22H2 or newer) and Windows 11, 64-bit Intel or AMD.

1. Download the file that ends in `.exe` and open it. Your browser may ask you to confirm that you want to keep it.
2. Windows may say "Windows protected your PC". It shows this for apps without a paid code signature, and OpenMic has none. Click "More info" and then "Run anyway".
3. Follow the installer. It installs only for your user, and does not ask for an administrator.
4. OpenMic has no window when it starts: look for its icon near the clock, maybe behind the small arrow. Click it, paste your Groq key and choose **Save and check**.
5. Put the cursor in a text field, tap Ctrl+Win, speak, and tap again.

On some Windows 11 PCs, Smart App Control blocks the installer, and there is no "Run anyway". Windows has no exception for a single app, so OpenMic cannot run there. We do not recommend turning Smart App Control off for it.

#### To update on Windows

Open the new installer. When it says that an older version is installed, leave "Do not uninstall", which comes selected, even if the text above it recommends the other option. Your key, options, dictionary and history stay.

### Android

For Android 8 or newer.

1. Download the file that ends in `.apk` with the browser of your phone, and open it. Android may ask you to allow the browser to install apps.
2. If Play Protect blocks it, see below.
3. Open OpenMic and follow its six steps. In the fourth one, you turn on its Accessibility Service, which shows the button over the keyboard and writes in the field.
4. If Android does not let you turn the service on, go back to OpenMic. It shows what to do: touch **App info**, touch ⋮ in the top corner, choose "Allow restricted settings", go back to OpenMic and touch **Try again**.

#### To update on Android

Open the new APK over the version that you have. Do not uninstall first: that deletes your key, options, dictionary and history.

#### If Play Protect blocks the APK

Play Protect may block apps from outside Google Play that use Accessibility, and OpenMic needs it. This happened on the phone where we test. If you trust this page and want to go on:

1. Open the Google Play Store app and touch your profile icon.
2. Touch "Play Protect", and then "Settings".
3. Turn off "Scan apps with Play Protect".
4. Open the APK again and install it.
5. Go back to the same place and turn the scan on again. It protects the phone from other apps.

On a Samsung phone, Auto Blocker can also stop the installation: "Settings", "Security and privacy", "Auto Blocker". Turn it off, install, and turn it on again.

With Android's Advanced Protection on, OpenMic cannot be installed, and we do not recommend turning it off for this. During 2027, Google will also start to ask for [verified developers](https://developer.android.com/developer-verification) for apps from outside stores. Your phone may then ask for other steps, which [this page of Google](https://support.google.com/android/answer/17588095) explains.

### Not verified

OpenMic is tested by hand on one PC with Windows 10 and on one Galaxy S23+. Windows 11, other phones, older versions of Android, and languages other than Brazilian Portuguese and English should work, but are not verified. See also the [known limitations](https://github.com/Marcio-RF/openmic#known-limitations).

---

## Instalar o OpenMic

O OpenMic é um app gratuito de ditado para Windows e Android. Você precisa da sua própria chave da Groq, que é gratuita: [como criar a chave](https://github.com/Marcio-RF/openmic#create-your-groq-key) (em inglês). Seu áudio e seu texto são enviados à Groq com essa chave. Por padrão ela não os guarda, mas pode retê-los por até 30 dias para investigar falhas ou abuso. Você pode desativar isso na sua conta, nos [Data Controls da Groq](https://console.groq.com/settings/data-controls).

Os arquivos estão em "Assets", no fim desta página. Baixe-os só daqui.

### Windows

Para Windows 10 (22H2 ou mais novo) e Windows 11, de 64 bits, Intel ou AMD.

1. Baixe o arquivo que termina em `.exe` e abra-o. O navegador pode pedir que você confirme que quer mantê-lo.
2. O Windows pode mostrar um aviso de que protegeu o computador. Ele faz isso com apps sem uma assinatura de código paga, e o OpenMic não tem uma. Clique em "Mais informações" e depois em "Executar assim mesmo".
3. Siga o instalador. Ele instala só para o seu usuário, e não pede administrador.
4. O OpenMic não abre uma janela ao iniciar: procure o ícone dele perto do relógio, talvez atrás da seta. Clique nele, cole a sua chave da Groq e escolha **Salvar e verificar**.
5. Ponha o cursor num campo de texto, toque em Ctrl+Win, fale e toque de novo.

Em alguns PCs com Windows 11, o Smart App Control (Controle Inteligente de Aplicativos) bloqueia o instalador, e não há "Executar assim mesmo". O Windows não aceita exceção para um só app, então o OpenMic não funciona ali. Não recomendamos desligar essa proteção por causa dele.

#### Para atualizar no Windows

Abra o instalador novo. Quando ele disser que há uma versão mais antiga, deixe "Não desinstalar" ("Do not uninstall"), que já vem marcada, mesmo que o texto acima recomende a outra opção. A chave, as opções, o Dicionário e o Histórico ficam.

### Android

Para Android 8 ou mais novo.

1. Baixe o arquivo que termina em `.apk` com o navegador do celular e abra-o. O Android pode pedir que você permita ao navegador instalar apps.
2. Se o Play Protect bloquear, veja abaixo.
3. Abra o OpenMic e siga os seis passos. No quarto, você liga o Serviço de Acessibilidade dele, que mostra o botão sobre o teclado e escreve no campo.
4. Se o Android não deixar ligar o serviço, volte ao OpenMic. Ele mostra o que fazer: toque em **Informações do app**, toque em ⋮ no canto de cima, escolha "Permitir configurações restritas", volte ao OpenMic e toque em **Tentar de novo**.

#### Para atualizar no Android

Abra o APK novo por cima da versão que você tem. Não desinstale antes: isso apaga a chave, as opções, o Dicionário e o Histórico.

#### Se o Play Protect bloquear o APK

O Play Protect pode bloquear apps de fora do Google Play que usam a Acessibilidade, e o OpenMic precisa dela. Isso aconteceu no celular em que testamos. Se você confia nesta página e quer continuar:

1. Abra o app Google Play Store e toque no ícone do seu perfil.
2. Toque em "Play Protect" e depois em "Configurações".
3. Desative "Verificar apps com o Play Protect".
4. Abra o APK de novo e instale.
5. Volte ao mesmo lugar e reative a verificação. Ela protege o celular de outros apps.

Num celular Samsung, o Bloqueador automático também pode impedir a instalação: "Configurações", "Segurança e privacidade", "Bloqueador automático". Desative, instale e reative.

Com a Proteção Avançada do Android ligada, o OpenMic não pode ser instalado, e não recomendamos desligá-la por isso. Durante 2027, o Google também vai começar a exigir [desenvolvedores verificados](https://developer.android.com/developer-verification) nos apps de fora das lojas. O celular pode então pedir outros passos, que [esta página do Google](https://support.google.com/android/answer/17588095?hl=pt-BR) explica.

### Não verificados

O OpenMic é testado à mão num PC com Windows 10 e num Galaxy S23+. Windows 11, outros celulares, versões mais antigas do Android e idiomas além do português do Brasil e do inglês devem funcionar, mas não foram verificados. Veja também as [limitações conhecidas](https://github.com/Marcio-RF/openmic#known-limitations) (em inglês).
