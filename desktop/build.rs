use std::path::Path;

fn main() {
    // The page's own fonts, for the app's screens: Tauri takes what's in ui/ into the app.
    let (from, to) = (Path::new("../web/fonts"), Path::new("ui/fonts"));
    std::fs::create_dir_all(to).expect("ui/fonts");
    for name in ["Geist-Variable.woff2", "GeistMono-Variable.woff2", "LICENSE.txt"] {
        println!("cargo:rerun-if-changed=../web/fonts/{name}");
        std::fs::copy(from.join(name), to.join(name)).expect(name);
    }
    println!("cargo:rerun-if-env-changed=AGENTBOOK_UPDATE_KEY");
    // The app's own commands, so that each needs a permission: a server's page has `shell` alone (allow in
    // src/page.rs), and the app's own screens the others (capabilities/screens.json).
    let commands = tauri_build::AppManifest::new().commands(&["shell", "screen", "press"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)).expect("tauri-build");
}
