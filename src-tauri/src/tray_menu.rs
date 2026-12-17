//! The tray icon's menu: which entries, in which order, and their labels. The frontend knows the
//! app language and sends the translated labels (`set_tray_labels`); until it does, or for any
//! label it leaves out, the English text is used.
//!
//! Plain Rust with no dependencies, so the tests run anywhere. The menu itself is built in lib.rs.

use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Entry {
    /// Menu id and English label.
    Item(&'static str, &'static str),
    Separator,
}

pub const MENU: &[Entry] = &[
    Entry::Item("show", "Show / Hide Nexis"),
    Entry::Separator,
    Entry::Item("hud", "Turn the in-game HUD on / off"),
    Entry::Item("hud-edit", "Edit HUD layout"),
    Entry::Item("scan", "Scan augments now"),
    Entry::Separator,
    Entry::Item("overlays", "Overlays"),
    Entry::Item("settings", "Settings"),
    Entry::Item("updates", "Check for updates"),
    Entry::Item("data", "Open data folder"),
    Entry::Separator,
    Entry::Item("quit", "Quit Nexis"),
];

/// Longest label shown (characters).
pub const MAX_LABEL: usize = 60;

/// The label for one entry: the translated one when it's usable, else the English text.
/// Control characters and `&` (a Windows menu mnemonic marker) are dropped.
pub fn label(labels: &HashMap<String, String>, id: &str, english: &str) -> String {
    let clean = |s: &str| -> String {
        s.chars()
            .filter(|c| !c.is_control() && *c != '&')
            .take(MAX_LABEL)
            .collect::<String>()
            .trim()
            .to_string()
    };
    labels
        .get(id)
        .map(|s| clean(s))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| clean(english))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn map(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn translated_labels_are_used() {
        let l = map(&[("show", "Mostrar / ocultar Nexis")]);
        assert_eq!(label(&l, "show", "Show / Hide Nexis"), "Mostrar / ocultar Nexis");
    }

    #[test]
    fn missing_or_blank_labels_fall_back_to_english() {
        let l = map(&[("quit", "   "), ("hud", "\n")]);
        assert_eq!(label(&l, "quit", "Quit Nexis"), "Quit Nexis");
        assert_eq!(label(&l, "hud", "Turn the in-game HUD on / off"), "Turn the in-game HUD on / off");
        assert_eq!(label(&HashMap::new(), "settings", "Settings"), "Settings");
    }

    #[test]
    fn labels_are_cleaned_and_capped() {
        let l = map(&[("data", "Abrir\tpasta && dados\u{7}"), ("show", &"x".repeat(500))]);
        assert_eq!(label(&l, "data", "Open data folder"), "Abrirpasta  dados");
        assert_eq!(label(&l, "show", "Show / Hide Nexis").chars().count(), MAX_LABEL);
    }

    #[test]
    fn menu_ids_are_unique_and_quit_is_last() {
        let ids: Vec<&str> = MENU
            .iter()
            .filter_map(|e| match e {
                Entry::Item(id, _) => Some(*id),
                Entry::Separator => None,
            })
            .collect();
        let mut sorted = ids.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), ids.len());
        assert_eq!(MENU.last(), Some(&Entry::Item("quit", "Quit Nexis")));
        assert!(!matches!(MENU.first(), Some(Entry::Separator)));
    }
}
