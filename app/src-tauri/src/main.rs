#![windows_subsystem = "windows"]

mod host;

fn main() {
    let root = dirs::data_local_dir().map(|path| path.join("GOdyssey"));
    host::run(root.as_deref());
}
