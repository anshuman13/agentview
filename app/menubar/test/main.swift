import Foundation

// Run by app/menubar/check.sh, compiled together with Health.swift.
let url = URL(string: "http://127.0.0.1:7777/api/health")!
func answer(_ status: Int) -> URLResponse? { HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil) }

let cases: [(String, URLResponse?, Bool)] = [
  ("200", answer(200), true),
  ("204", answer(204), true),
  ("no answer", nil, false),
  ("500", answer(500), false),
  ("503", answer(503), false),
  ("404", answer(404), false),
  ("not HTTP", URLResponse(url: url, mimeType: nil, expectedContentLength: 0, textEncodingName: nil), false),
]
var failed = 0
for (name, res, want) in cases where healthy(res) != want {
  print("FAIL healthy(\(name)) should be \(want)")
  failed += 1
}
print(failed == 0 ? "health: \(cases.count) cases pass" : "health: \(failed) of \(cases.count) cases fail")
exit(failed == 0 ? 0 : 1)
