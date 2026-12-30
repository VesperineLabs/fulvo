# Chamado pelo COPR (método "make srpm") para montar o pacote-fonte.
srpm:
	dnf -y install cargo git-core rpm-build tar zstd
	bash packaging/srpm.sh "$(outdir)"
