# Meu Ponto — Torres Studio 3D (v4)

Aplicativo web (PWA) com servidor Supabase. A interface publicada usa somente a chave pública de integração. A chave de serviço e o código de ativação não são publicados.

## Uso
- Primeiro acesso: escolha ADMIN e ative o administrador com o código de ativação, definindo senha exclusiva.
- Configure a jornada e as coordenadas do local de trabalho no perfil ADMIN antes de cadastrar funcionários.
- Defina a senha inicial da sessão, cadastre os códigos e nomes. A troca da senha inicial pelo funcionário é obrigatória.
- Funcionários consultam somente seu histórico e registram automaticamente por GPS, com autorização do navegador e conexão. O horário vem do servidor. Não há campo de horário manual no perfil do funcionário.
- Exclusivamente o administrador inclui, corrige, exclui, ajusta saldo ou importa registros, com auditoria.
- Para registros anteriores, abra o respectivo perfil administrativo e use a opção de importar dados locais do mesmo navegador ou restaurar um backup JSON. Os dados locais anteriores não são removidos pelo aplicativo.

## Infraestrutura
- backend/schema.sql: modelo de dados, bloqueio de acesso direto pelas contas de cliente e funções de gravação/auditoria.
- backend/edge.js: fonte da Edge Function meu-ponto; hospede com verificação manual de tokens Supabase Auth e segredos de servidor no ambiente. Configure MEU_PONTO_SETUP_HASH (SHA-256 do código de ativação). No ambiente já implantado, o hash foi definido na configuração da implantação, não no repositório.
- index.html e sw.js: interface e atualização de cache. O GitHub Pages permanece apenas como hospedagem da interface.
- O aplicativo requer HTTPS, internet e GPS com a página ativa. A localização enviada pelo navegador pode ser adulterada; a conferência geográfica não prova presença incontestável. A detecção de pausas dentro da mesma área de trabalho não é garantida. A senha inicial compartilhada requer distribuição segura. Antes de utilizar como registro oficial de jornada, valide com um especialista os requisitos legais e de privacidade aplicáveis.
