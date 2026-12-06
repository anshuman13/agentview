import Foundation

// The watchdog's verdict on one probe: the server is healthy only when it answered with a 2xx status. No answer, or an
// answer like a 500 or a 503, counts as a failure.
func healthy(_ res: URLResponse?) -> Bool {
  guard let http = res as? HTTPURLResponse else { return false }
  return (200..<300).contains(http.statusCode)
}
