# Receita do pacote no COPR. A versão é trocada pela da última tag em packaging/srpm.sh.
# Se mudar só esta receita, sem versão nova do Fulvo, aumente o Release.
%global debug_package %{nil}

Name:           fulvo
Version:        0.6.0
Release:        1%{?dist}
Summary:        Cliente de API local, sem login
License:        MIT AND Apache-2.0 AND BSD-3-Clause AND ISC AND MPL-2.0 AND Unicode-3.0 AND Zlib
URL:            https://github.com/VesperineLabs/fulvo
Source0:        fulvo-%{version}.tar.gz
Source1:        fulvo-%{version}-vendor.tar.zst

BuildRequires:  cargo
BuildRequires:  desktop-file-utils
BuildRequires:  gcc
BuildRequires:  rust
BuildRequires:  zstd
BuildRequires:  pkgconfig(dbus-1)
BuildRequires:  pkgconfig(gtk+-3.0)
BuildRequires:  pkgconfig(openssl)
BuildRequires:  pkgconfig(webkit2gtk-4.1)
Requires:       hicolor-icon-theme

%description
Cliente de API para desktop. Sem login e sem conta: as requisições, os ambientes
e o histórico ficam só no computador, criptografados com uma chave guardada no
chaveiro do sistema.

%prep
%autosetup -a 1
mv vendor src-tauri/vendor
mkdir -p src-tauri/.cargo
cat > src-tauri/.cargo/config.toml <<'EOF'
[source.crates-io]
replace-with = "vendored-sources"
[source.vendored-sources]
directory = "vendor"
[net]
offline = true
EOF

%build
# As opções de compilação são as do próprio projeto, em Cargo.toml.
unset RUSTFLAGS
cd src-tauri
cargo build --release --locked --features tauri/custom-protocol

%check
unset RUSTFLAGS
cd src-tauri
cargo test --release --locked --features tauri/custom-protocol

%install
install -Dpm755 src-tauri/target/release/fulvo %{buildroot}%{_bindir}/fulvo
sed -e 's/{{exec}}/fulvo/' -e 's/{{icon}}/fulvo/' src-tauri/fulvo.desktop > Fulvo.desktop
desktop-file-install --dir=%{buildroot}%{_datadir}/applications Fulvo.desktop
for t in 32 64 128; do
  install -Dpm644 src-tauri/icons/${t}x${t}.png %{buildroot}%{_datadir}/icons/hicolor/${t}x${t}/apps/fulvo.png
done
install -Dpm644 src-tauri/icons/128x128@2x.png %{buildroot}%{_datadir}/icons/hicolor/256x256/apps/fulvo.png

%files
%license LICENSE THIRD-PARTY-NOTICES.txt THIRD-PARTY-RUST.txt
%doc README.md
%{_bindir}/fulvo
%{_datadir}/applications/Fulvo.desktop
%{_datadir}/icons/hicolor/*/apps/fulvo.png
