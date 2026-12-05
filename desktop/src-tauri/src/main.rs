// Dental Hub desktop shell.
// It does three things: starts the local server that ships inside the installer, waits until it answers, then shows the same web app in a window.
// The web app itself is unchanged. It also runs alone in any browser.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::TcpStream;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, RunEvent};

const PORT: u16 = 4317;
struct Server(Mutex<Option<Child>>);

fn main() {
    let app = tauri::Builder::default()
        .manage(Server(Mutex::new(None)))
        .setup(|app| {
            let bundle = app.path().resource_dir()?.join("app");
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            let node = bundle.join(if cfg!(windows) { "node.exe" } else { "node" });
            let mut cmd = Command::new(node);
            cmd.arg(bundle.join("server").join("dist").join("main.js"))
                .current_dir(&bundle)
                .env("PORT", PORT.to_string())
                .env("HOST", "127.0.0.1") // only this computer can reach the server
                .env("DH_DATA_DIR", data.join("pg"))
                .env("DH_FILES_DIR", data.join("files"))
                .env("DH_SEED_ON_EMPTY", "1")
                .env("SEED_PATIENTS", "2000")
                .env("SEED_INVOICES", "4000");
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000); // no black console window
            }
            let child = cmd.spawn()?;
            *app.state::<Server>().0.lock().unwrap() = Some(child);

            let window = app.get_webview_window("main").expect("main window");
            std::thread::spawn(move || {
                // First start can take minutes (database setup and sample data), so wait up to 15 minutes.
                for _ in 0..1800 {
                    if TcpStream::connect(("127.0.0.1", PORT)).is_ok() {
                        let url = format!("http://127.0.0.1:{PORT}/").parse().expect("url");
                        let _ = window.navigate(url);
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(500));
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Dental Hub");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(mut child) = handle.state::<Server>().0.lock().unwrap().take() {
                let _ = child.kill(); // the server stops the database it started
                let _ = child.wait();
            }
        }
    });
}
