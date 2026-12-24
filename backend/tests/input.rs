use std::{
    cell::Cell,
    io::{self, Cursor, Read},
};

use godyssey_core::{Mode, ReadError, read_v2, validate_v2};

const SAMPLE: &[u8] = include_bytes!("../../docs/contracts/example.synthetic.json");

#[test]
fn exact_size_is_accepted_but_excess_input_stops_after_one_extra_byte() {
    let result = read_v2(SAMPLE, Mode::Synthetic, SAMPLE.len(), &|| false).unwrap();
    assert_eq!(result.view(), validate_v2(SAMPLE, Mode::Synthetic).unwrap().view());
    let mut long = Cursor::new(SAMPLE).chain(io::repeat(b' '));
    assert!(matches!(
        read_v2(&mut long, Mode::Synthetic, SAMPLE.len(), &|| false),
        Err(ReadError::TooLarge)
    ));
    let mut short = Cursor::new(SAMPLE);
    assert!(matches!(
        read_v2(&mut short, Mode::Synthetic, 20, &|| false),
        Err(ReadError::TooLarge)
    ));
    assert_eq!(short.position(), 21);
    assert!(matches!(
        read_v2(SAMPLE, Mode::Personal, SAMPLE.len(), &|| false),
        Err(ReadError::Invalid(_))
    ));
}

#[test]
fn cancelled_read_does_not_consume_the_rest_or_publish_an_incomplete_prefix() {
    let mut source = Cursor::new(SAMPLE);
    assert!(matches!(
        read_v2(&mut source, Mode::Synthetic, SAMPLE.len(), &|| true),
        Err(ReadError::Cancelled)
    ));
    assert_eq!(source.position(), 0);
    let checks = Cell::new(0);
    let mut input = io::repeat(b' ');
    assert!(matches!(
        read_v2(&mut input, Mode::Synthetic, usize::MAX, &|| {
            checks.set(checks.get() + 1);
            checks.get() == 2
        }),
        Err(ReadError::Cancelled)
    ));
    assert_eq!(checks.get(), 2);
}

struct InterruptedThenFailed(bool);

impl Read for InterruptedThenFailed {
    fn read(&mut self, _bytes: &mut [u8]) -> io::Result<usize> {
        if !self.0 {
            self.0 = true;
            return Err(io::ErrorKind::Interrupted.into());
        }
        Err(io::Error::new(io::ErrorKind::PermissionDenied, "private-message"))
    }
}

#[test]
fn file_errors_do_not_include_the_original_message_and_external_references_are_rejected() {
    let error = read_v2(InterruptedThenFailed(false), Mode::Synthetic, 256, &|| false)
        .err().unwrap();
    assert_eq!(error, ReadError::Io(io::ErrorKind::PermissionDenied));
    assert!(!error.to_string().contains("private-message"));
    for data in [
        &b"<script>not-a-snapshot</script>"[..],
        br#"{"$ref":"https://example.invalid/data"}"#,
        br#"{"$ref":"file:///not-an-input"}"#,
        &SAMPLE[..SAMPLE.len() / 2],
    ] {
        assert!(matches!(
            read_v2(data, Mode::Synthetic, SAMPLE.len(), &|| false),
            Err(ReadError::Invalid(_))
        ));
    }
}
