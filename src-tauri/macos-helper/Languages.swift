import Foundation

/// Everything the text reading needs to know about a game language. To add one, add a row to `all`
/// here, in src/language.rs and in src/i18n/languages.ts (docs/ARCHITECTURE.md lists the steps).
struct ScreenLanguage: Sendable {
    /// The same code as in the app's settings.
    let code: String
    /// What Vision is asked to read. The first one counts most: it reads no Hangul unless Korean leads.
    let vision: [String]
    /// The same for the champion names on the shop cards, which many languages leave in Latin letters.
    let shopVision: [String]
    /// Whether Vision's quick mode knows the letters. If not, any text it sees gets the slow look, and
    /// the slow mode has a text model of its own, which macOS compiles and loads apart.
    let quickMode: Bool
    /// The characters, for a script where one or two of them make a whole name ("멜", "곡궁"). Vision
    /// skips names that short unless it looks at one card at a time.
    let shortNames: ClosedRange<UInt32>?
    /// Titles of the augment and item choices, in lower case.
    let headers: [String]
    /// Parts of those titles that even a poor quick read gets right.
    let headerParts: [String]
    /// A few words to load the text model with.
    let sample: String

    static let all = [
        ScreenLanguage(
            code: "vi",
            vision: ["vi-VN", "en-US"],
            shopVision: ["en-US"],
            quickMode: true,
            shortNames: nil,
            headers: [
                "chọn một", "chon mot", "chọn lõi", "chon loi", "nâng cấp", "nang cap",
                "chọn 1", "chon 1", "trang bị", "trang bi", "tạo tác", "tao tac",
                "vật phẩm", "vat pham", "vũ khí", "vu khi", "lò rèn", "lo ren", "búa rèn", "bua ren",
            ],
            // No short ASCII parts ("ren", "cap", "tao", "mot", "vu"): opponent names have them
            headerParts: ["chọn", "chon", "lõi", "nâng", "cấp", "tạo", "tác", "vật", "vũ", "rèn"],
            sample: "Vòng 4-5"
        ),
        ScreenLanguage(
            code: "en",
            vision: ["en-US", "vi-VN"],
            shopVision: ["en-US"],
            quickMode: true,
            shortNames: nil,
            headers: [
                "choose one", "choose an augment", "select an augment",
                "choose an item", "select an item", "armory", "artifact", "radiant", "anvil",
            ],
            headerParts: ["choose", "select", "augment", "armory", "artifact", "radiant", "anvil"],
            sample: "Round 4-5"
        ),
        ScreenLanguage(
            code: "ko",
            vision: ["ko-KR", "en-US"],
            shopVision: ["ko-KR", "en-US"],
            quickMode: false,
            shortNames: 0xAC00...0xD7A3,
            // All say "선택" (choose). A bare "증강" or "아이템" is also in combat notices and item
            // tooltips that show in the same place.
            headers: [
                "하나 선택", "하나를 선택", "증강 선택", "증강을 선택",
                "아이템 선택", "아이템을 선택", "유물 선택", "유물을 선택",
            ],
            headerParts: ["선택"],
            sample: "하나 선택"
        ),
    ]

    /// The language with this code. Vietnamese, which also reads English, when there is none.
    static func named(_ code: String?) -> ScreenLanguage {
        all.first { $0.code == code } ?? all[0]
    }

    static func named(_ code: UnsafePointer<CChar>?) -> ScreenLanguage {
        named(code.map { String(cString: $0) })
    }

    /// Which text model a read in these Vision languages uses.
    static func model(vision: [String], quick: Bool) -> String {
        guard !quick, let own = all.first(where: { !$0.quickMode && $0.vision.first == vision.first }) else { return "latin" }
        return own.code
    }

    /// Whether `c` can be a name all by itself.
    func isShortName(_ c: Character) -> Bool {
        guard let shortNames else { return false }
        return c.unicodeScalars.contains { shortNames.contains($0.value) }
    }

    func hasShortNameLetters(_ text: String) -> Bool {
        text.contains(where: isShortName)
    }

    /// Whether `text` (in lower case) has one of the choice titles in it.
    private func hasHeader(_ text: String) -> Bool {
        // Vision drops some spaces between short words
        guard shortNames != nil else { return headers.contains { text.contains($0) } }
        let unspaced = { (s: String) in s.filter { !$0.isWhitespace } }
        let read = unspaced(text)
        return headers.contains { read.contains(unspaced($0)) }
    }

    /// Titles are looked for in every language: the game and the app may be set to different ones.
    static func isHeader(_ text: String) -> Bool {
        let lower = text.lowercased()
        return all.contains { $0.hasHeader(lower) }
    }

    static func mayBeHeader(_ text: String) -> Bool {
        let lower = text.lowercased()
        return all.contains { $0.headerParts.contains { lower.contains($0) } }
    }
}
