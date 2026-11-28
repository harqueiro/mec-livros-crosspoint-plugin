# mec-livros-crosspoint-plugin
MEC Livros — CrossPoint X4 é um plugin web para o firmware CrossPoint do leitor Xteink X4 que permite pesquisar o acervo da biblioteca digital MEC Livros, gerenciar empréstimos e baixar livros em EPUB diretamente para o cartão SD do aparelho pelo navegador (em File Transfer → Plugins).

Principais funcionalidades
EPUB completo para livros emprestados: baixa a obra integral quando há um empréstimo ativo na conta, com opção de emprestar, renovar e devolver diretamente pela interface do plugin.

Amostras gratuitas em EPUB: baixa a amostra oficial ((Amostra).epub) para livros sem empréstimo ativo.

Obras de domínio público: permite pesquisar, filtrar e baixar livros em domínio público integralmente sem exigir empréstimo.

Otimização automática para o X4: divide capítulos muito longos, redimensiona imagens grandes preservando o formato da capa e permite remover fontes embutidas pesadas para abrir mais rápido no ESP32-C3.

Organização na pasta do X4: detecta automaticamente /Books ou /Livros (configurável) e salva os arquivos no padrão Título - Autor.epub.

Respeito à autorização e ao prazo: valida token de sessão e prazo de vencimento, mantendo cache local dos empréstimos ativos e suporte à proteção de prazo no dispositivo (/api/book-key) quando disponível no firmware.

Privacidade e persistência local: a autenticação é feita exclusivamente por cookies de sessão (auth_token e refresh_token opcional) gravados localmente no cartão SD e em backup no navegador, sem nunca solicitar senha gov.br, CPF ou 2FA.
