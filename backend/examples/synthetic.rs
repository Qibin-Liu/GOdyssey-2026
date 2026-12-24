//! 仅使用随项目提供的合成输入，将重建后的 v2 JSON 写到标准输出。
use godyssey_core::{Mode, build_v2, validate_v2};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let bytes = include_bytes!("../../docs/contracts/example.synthetic.json");
    let input = validate_v2(bytes, Mode::Synthetic)?;
    let output = build_v2(input.view(), input.generated_at().parse()?)?;
    output.write_to(std::io::stdout().lock())?;
    Ok(())
}
