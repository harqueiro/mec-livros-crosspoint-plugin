# MEC Livros Crosspoint Plugin
MEC Livros — CrossPoint X4 é um plugin web para o firmware CrossPoint do leitor Xteink X4 que permite pesquisar o acervo da biblioteca digital MEC Livros, gerenciar empréstimos e baixar livros em EPUB diretamente para o cartão SD do aparelho pelo navegador (em File Transfer → Plugins).

# Principais funcionalidades

● EPUB completo para livros emprestados: baixa a obra integral quando há um empréstimo ativo na conta, com opção de emprestar, renovar e devolver diretamente pela interface do plugin.

● Amostras gratuitas em EPUB: baixa a amostra oficial ((Amostra).epub) para livros sem empréstimo ativo.

● Obras de domínio público: permite pesquisar, filtrar e baixar livros em domínio público integralmente sem exigir empréstimo.

● Otimização automática para o X4: divide capítulos muito longos, redimensiona imagens grandes preservando o formato da capa e permite remover fontes embutidas pesadas para abrir mais rápido no ESP32-C3.

● Organização na pasta do X4: detecta automaticamente /Books ou /Livros (configurável) e salva os arquivos no padrão Título - Autor.epub.

● Respeito à autorização e ao prazo: valida token de sessão e prazo de vencimento, mantendo cache local dos empréstimos ativos e suporte à proteção de prazo no dispositivo (/api/book-key) quando disponível no firmware.

● Privacidade e persistência local: a autenticação é feita exclusivamente por cookies de sessão (auth_token e refresh_token opcional) gravados localmente no cartão SD e em backup no navegador, sem nunca solicitar senha gov.br, CPF ou 2FA.

> [ATENÇÃO]⚠️
>Login manual via cookies: cookies protegidos (HttpOnly) não podem ser capturados automaticamente pelo plugin por segurança do navegador; nunca informe senha gov.br, CPF ou código 2FA no plugin.


# Como instalar

Baixe e extraia o ZIP: descompacte o arquivo MEC-Livros-CrossPoint-X4.zip e confirme que a pasta mec-livros contém diretamente os arquivos manifest.json e plugin.js (sem subpasta duplicada).

Copie para o cartão SD: coloque a pasta mec-livros dentro de /.crosspoint/plugins/ (ou /plugins/, conforme a versão do seu CrossPoint) no cartão SD do Xteink X4. Se você tinha versões anteriores com device.json ou README.md nessa pasta, apague esses dois arquivos.

Ative os plugins no X4: no aparelho, vá em Settings → Connectivity → Plugins e habilite o suporte a plugins.

Abra a interface web: conecte o X4 ao Wi-Fi, ative o modo File Transfer e acesse [http://crosspoint.local/plugins](http://crosspoint.local/plugins) (ou o IP exibido na tela do X4 + /plugins) pelo navegador do celular ou computador.

Configure seu token de sessão:

Faça login normalmente em meclivros.mec.gov.br no navegador.

Abra as Ferramentas do Desenvolvedor (F12) → Application (ou Armazenamento) → Cookies → [https://meclivros.mec.gov.br](https://meclivros.mec.gov.br).

Copie o valor de auth_token (e opcionalmente refresh_token para renovação automática) e cole na engrenagem Configurações do plugin no CrossPoint, clicando em Salvar.

# Limitações
Funciona apenas pela interface web (File Transfer): como o MEC Livros entrega capítulos separados (Readium WebPub) em vez de um .epub pronto, o CrossPoint não consegue montar o livro diretamente na tela do X4 sem um servidor intermediário; por isso, a busca e o download acontecem pelo navegador enquanto o X4 está em File Transfer.

Limite de 1 empréstimo ativo: a plataforma MEC Livros permite apenas um livro emprestado por vez na conta (ao emprestar outro, o plugin pergunta se você deseja devolver o anterior).

Limite de 4 empréstimos por mês.
