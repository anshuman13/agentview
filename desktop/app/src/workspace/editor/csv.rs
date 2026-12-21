// CSV and TSV files shown as a table, ported from web/src/workspace/docs/csv.ts.

pub fn is_table(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.ends_with(".csv") || lower.ends_with(".tsv")
}

// The delimiter of the first line: the one that splits it most outside quotes, tab for a .tsv.
pub fn sniff_delimiter(text: &str, path: &str) -> char {
    if path.to_ascii_lowercase().ends_with(".tsv") {
        return '\t';
    }
    let line = text.split_inclusive('\n').next().unwrap_or_default();
    let mut bare = String::new();
    let mut quoted = false;
    for c in line.chars() {
        if c == '"' {
            quoted = !quoted;
        } else if !quoted {
            bare.push(c);
        }
    }
    let count = |d: char| bare.matches(d).count();
    [',', ';', '\t', '|']
        .into_iter()
        .fold(',', |best, d| if count(d) > count(best) { d } else { best })
}

pub fn parse_csv(text: &str, delim: char) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.strip_prefix('\u{feff}').unwrap_or(text).chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            if c != '"' {
                field.push(c);
            } else if chars.peek() == Some(&'"') {
                field.push('"');
                chars.next();
            } else {
                quoted = false;
            }
        } else if c == '"' && field.is_empty() {
            quoted = true;
        } else if c == delim {
            row.push(std::mem::take(&mut field));
        } else if c == '\n' || c == '\r' {
            if c == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
        } else {
            field.push(c);
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_quotes_escaped_quotes_newlines_in_fields_and_crlf() {
        let rows = parse_csv("a,b\r\n\"x, y\",\"say \"\"hi\"\"\"\n\"two\nlines\",3\n", ',');
        assert_eq!(rows, [["a", "b"], ["x, y", "say \"hi\""], ["two\nlines", "3"]]);
    }

    #[test]
    fn sniffs_the_delimiter_from_the_first_line() {
        assert_eq!(sniff_delimiter("a;b;\"c,d\"\n1;2;3", ""), ';');
        assert_eq!(sniff_delimiter("a\tb\n", ""), '\t');
        assert_eq!(sniff_delimiter("a,b", ""), ',');
        assert_eq!(sniff_delimiter("a,b", "x.tsv"), '\t');
    }
}
