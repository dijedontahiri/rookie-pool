import Foundation
import Vision
let url=URL(fileURLWithPath:CommandLine.arguments[1]),request=VNDetectBarcodesRequest()
request.symbologies=[.qr]
try VNImageRequestHandler(url:url,options:[:]).perform([request])
guard let code=request.results?.first?.payloadStringValue else{exit(1)}
print(code)
