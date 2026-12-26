//! Dates as JavaScript writes them: 2026-12-25T18:00:00.000Z.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub fn iso(t: SystemTime) -> String {
    let ms = t.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64;
    let (day, ms) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    let (y, m, d) = date(day);
    let s = ms / 1000;
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", s / 3600, s / 60 % 60, s % 60, ms % 1000)
}

pub fn read(text: &str) -> Option<SystemTime> {
    let n = |a: usize, b: usize| text.get(a..b)?.parse::<i64>().ok();
    if !text.ends_with('Z') || text.get(10..11)? != "T" {
        return None;
    }
    let ms = text.get(20..).and_then(|f| f.trim_end_matches('Z').get(..3)).and_then(|f| f.parse::<i64>().ok()).unwrap_or(0);
    let s = days(n(0, 4)?, n(5, 7)?, n(8, 10)?) * 86400 + n(11, 13)? * 3600 + n(14, 16)? * 60 + n(17, 19)?;
    UNIX_EPOCH.checked_add(Duration::from_millis(u64::try_from(s * 1000 + ms).ok()?))
}

// Between days since 1970 and a date (Howard Hinnant's algorithms).
fn date(day: i64) -> (i64, i64, i64) {
    let z = day + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, doy - (153 * mp + 2) / 5 + 1)
}
fn days(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn there_and_back() {
        for t in ["1970-01-01T00:00:00.000Z", "2026-12-25T18:09:07.045Z", "2028-02-29T23:59:59.999Z", "2100-03-01T00:00:00.000Z"] {
            assert_eq!(iso(read(t).unwrap()), t);
        }
        assert_eq!(iso(UNIX_EPOCH + Duration::from_millis(1_798_222_147_045)), "2026-12-25T18:09:07.045Z");
        assert_eq!(read("2026-12-25T18:09:07Z"), read("2026-12-25T18:09:07.000Z"));
        for no in ["", "today", "2026-12-25", "2026-12-25T18:09:07+01:00"] {
            assert_eq!(read(no), None, "{no}");
        }
    }
}
