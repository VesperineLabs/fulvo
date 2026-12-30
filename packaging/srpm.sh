#!/bin/bash
# Monta o SRPM da última versão lançada (a maior tag vX.Y.Z), com as bibliotecas em Rust dentro,
# porque o COPR compila sem internet. Uso: packaging/srpm.sh PASTA_DE_SAIDA
set -euo pipefail
saida=$(realpath "$1")
raiz=$(realpath "$(dirname "$0")/..")
git() { command git -c safe.directory="$raiz" -C "$raiz" "$@"; }

tag=$(git tag -l 'v[0-9]*' --sort=-v:refname | sed -n 1p)
[ -n "$tag" ] || { echo "Nenhuma tag de versão encontrada." >&2; exit 1; }
versao=${tag#v}
echo "Versão: $versao"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git archive --prefix="fulvo-$versao/" -o "$tmp/fulvo-$versao.tar.gz" "$tag"
tar -xzf "$tmp/fulvo-$versao.tar.gz" -C "$tmp"
(cd "$tmp/fulvo-$versao/src-tauri" && cargo vendor --locked vendor >/dev/null)
XZ_OPT="-T0 -6" tar -cJf "$tmp/fulvo-$versao-vendor.tar.xz" -C "$tmp/fulvo-$versao/src-tauri" vendor

sed "s/^Version:.*/Version:        $versao/" "$raiz/packaging/fulvo.spec" > "$tmp/fulvo.spec"
rpmbuild -bs --define "_sourcedir $tmp" --define "_srcrpmdir $saida" "$tmp/fulvo.spec"
