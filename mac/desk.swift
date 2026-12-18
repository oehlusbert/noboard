import AVFoundation
import CoreImage
import ImageIO

func fail(_ message: String, _ code: Int32 = 1) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(code)
}

final class Desk: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    let once = CommandLine.arguments.contains("--once")
    let context = CIContext()
    let space = CGColorSpaceCreateDeviceRGB()
    let quality = CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String)
    var seq = 0

    func captureOutput(_ output: AVCaptureOutput, didOutput sample: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let buffer = sample.imageBuffer else { return }
        seq += 1
        if once && seq <= 30 { return }
        let age = CMClockGetTime(CMClockGetHostTimeClock()).seconds - sample.presentationTimeStamp.seconds
        let time = (Date().timeIntervalSince1970 - age) * 1000
        let image = CIImage(cvPixelBuffer: buffer)       // Desk View already gives the desk as the user sees it: hands from the bottom
        let small = image.transformed(by: CGAffineTransform(scaleX: 1280 / image.extent.width, y: 960 / image.extent.height))
        guard let jpeg = context.jpegRepresentation(of: small, colorSpace: space, options: [quality: 0.7]) else { fail("Could not encode the desk picture.") }
        let out = FileHandle.standardOutput
        do {
            if !once {
                let header = "--frame\r\nContent-Type: image/jpeg\r\nContent-Length: \(jpeg.count)\r\nX-Capture-Time: \(time)\r\nX-Seq: \(seq)\r\n\r\n"
                try out.write(contentsOf: Data(header.utf8))
            }
            try out.write(contentsOf: jpeg)
            if once { exit(0) }
            try out.write(contentsOf: Data("\r\n".utf8))
        } catch { exit(0) }
    }
}

signal(SIGPIPE, SIG_IGN)
let status = AVCaptureDevice.authorizationStatus(for: .video)
if status == .denied || status == .restricted { fail("Camera access was refused.", 5) }
let devices = AVCaptureDevice.DiscoverySession(deviceTypes: [.deskViewCamera], mediaType: .video, position: .unspecified).devices
guard let camera = devices.first(where: { $0.localizedName.contains("MacBook") }) else { fail("No MacBook Desk View camera found.") }
guard let input = try? AVCaptureDeviceInput(device: camera) else { fail("Could not open Desk View.") }
let session = AVCaptureSession(), output = AVCaptureVideoDataOutput(), desk = Desk()
guard session.canAddInput(input) else { fail("Could not add the desk camera.") }
session.addInput(input)
// Write on the capture queue so a slow pipe drops frames at the camera.
output.alwaysDiscardsLateVideoFrames = true
output.setSampleBufferDelegate(desk, queue: DispatchQueue(label: "desk"))
guard session.canAddOutput(output) else { fail("Could not add the video output.") }
session.addOutput(output)
NotificationCenter.default.addObserver(forName: AVCaptureSession.runtimeErrorNotification, object: session, queue: nil) { _ in
    fail("Desk View stopped.")
}
session.startRunning()
guard session.isRunning else { fail("Desk View did not start.") }
RunLoop.main.run()
