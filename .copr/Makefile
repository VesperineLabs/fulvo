# Chamado pelo COPR (método "make srpm") para montar o pacote-fonte.
srpm:
	dnf -y install cargo git-core rpm-build tar xz
	bash packaging/srpm.sh "$(outdir)"
