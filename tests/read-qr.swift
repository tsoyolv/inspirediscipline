import CoreImage
import Foundation

// The test sends a cropped screenshot through a pipe. Never save the invite to disk.
let context = CIContext(options: [.useSoftwareRenderer: true])
guard let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: context,
                                options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]),
      let image = CIImage(data: FileHandle.standardInput.readDataToEndOfFile()),
      let code = detector.features(in: image).first as? CIQRCodeFeature,
      let link = code.messageString else { exit(1) }
FileHandle.standardOutput.write(Data(link.utf8))
