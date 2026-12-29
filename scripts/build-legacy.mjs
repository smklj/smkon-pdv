import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const legacyDir = path.join(rootDir, ".legacy-build");
const arch = process.argv.includes("--ia32") ? "ia32" : "x64";
const electronVersion = "22.3.27";

console.log(`Preparando build legado (Electron ${electronVersion}, arch=${arch}) em ${legacyDir}...`);

if (!fs.existsSync(path.join(rootDir, "dist")) || !fs.existsSync(path.join(rootDir, "dist-electron"))) {
  throw new Error("Execute 'npm run build' antes de rodar o build legado.");
}

fs.rmSync(legacyDir, { recursive: true, force: true });
fs.mkdirSync(legacyDir, { recursive: true });

for (const folder of ["dist", "dist-electron", "build"]) {
  fs.cpSync(path.join(rootDir, folder), path.join(legacyDir, folder), { recursive: true });
}

const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const legacyPkg = {
  name: rootPkg.name,
  version: rootPkg.version,
  private: true,
  author: rootPkg.author || "SMKON Sistemas",
  description: `${rootPkg.description} (Edição Legada Win7/8/8.1)`,
  main: "dist-electron/main.js",
  dependencies: {
    ...rootPkg.dependencies,
    "better-sqlite3": "9.6.0",
  },
  devDependencies: {
    electron: electronVersion,
    "electron-builder": "^24.13.3",
  },
  build: {
    appId: "br.com.smkon.pdv.legacy",
    productName: "SMKON PDV",
    directories: {
      output: path.join(rootDir, "release"),
    },
    files: [
      "dist/**/*",
      "dist-electron/**/*",
      "package.json",
      "build/icon.ico",
      "build/icon.svg",
      "build/icon.png",
    ],
    win: {
      target: [{ target: "nsis", arch: [arch] }],
      artifactName:
        arch === "ia32"
          ? "SMKON-PDV-Windows-7-8-8.1-32bit-Setup.${ext}"
          : "SMKON-PDV-Windows-7-8-8.1-Setup.${ext}",
      icon: "build/icon.ico",
      signAndEditExecutable: false,
    },
    nsis: {
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      include: "build/installer-legacy.nsh",
      createDesktopShortcut: true,
      installerIcon: "build/icon.ico",
      uninstallerIcon: "build/icon.ico",
      installerHeaderIcon: "build/icon.ico",
      shortcutName: "SMKON PDV",
      createStartMenuShortcut: true,
    },
  },
};

fs.writeFileSync(path.join(legacyDir, "package.json"), JSON.stringify(legacyPkg, null, 2), "utf8");

console.log("Instalando Electron 22.3.27 e dependências (sem compilar nativos para Node)...");
execSync("npm install --no-audit --no-fund --ignore-scripts", {
  cwd: legacyDir,
  stdio: "inherit",
});

console.log(`Baixando binário pré-compilado de better-sqlite3@9.6.0 para Electron ${electronVersion} (${arch})...`);
const sqliteDir = path.join(legacyDir, "node_modules", "better-sqlite3");
execSync(`npx --yes prebuild-install -r electron -t ${electronVersion} --arch ${arch}`, {
  cwd: sqliteDir,
  stdio: "inherit",
});

console.log(`Empacotando instalador legado (${arch})...`);
execSync(`npx electron-builder --win nsis --${arch}`, {
  cwd: legacyDir,
  stdio: "inherit",
  env: {
    ...process.env,
    CSC_IDENTITY_AUTO_DISCOVERY: "false",
  },
});

console.log("Build legado concluído! Verifique a pasta release/.");
