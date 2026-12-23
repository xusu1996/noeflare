import AppKit
import ScreenCaptureKit

/// A single explicit system selection, independent of the persistent access switch.
/// Never enumerate other windows, cache the filter, or start a recording stream.
final class ScreenSelection: NSObject, SCContentSharingPickerObserver {
    typealias Completion = (Result<CGImage?,Error>) -> Void
    private var completion: Completion?
    private var processing = false

    func present(_ callback:@escaping Completion) {
        guard completion == nil else { return }
        completion = callback
        let picker = SCContentSharingPicker.shared
        var config = SCContentSharingPickerConfiguration()
        config.allowedPickerModes = [.singleWindow,.singleDisplay]
        config.allowsChangingSelectedContent = false
        picker.defaultConfiguration = config
        picker.add(self)
        picker.isActive = true
        picker.present()
    }

    private func finish(_ outcome:Result<CGImage?,Error>) {
        guard let callback = completion else { return }
        completion = nil
        let picker = SCContentSharingPicker.shared
        picker.remove(self)
        picker.isActive = false
        callback(outcome)
    }

    func contentSharingPicker(_ picker:SCContentSharingPicker, didCancelFor stream:SCStream?) {
        DispatchQueue.main.async { [weak self] in
            guard let self, !self.processing else { return }
            self.finish(.success(nil))
        }
    }

    func contentSharingPickerStartDidFailWithError(_ error:Error) {
        DispatchQueue.main.async { [weak self] in self?.finish(.failure(error)) }
    }

    func contentSharingPicker(_ picker:SCContentSharingPicker, didUpdateWith filter:SCContentFilter, for stream:SCStream?) {
        Task { @MainActor [weak self] in
            guard let self, self.completion != nil, !self.processing else { return }
            self.processing = true
            let scale = CGFloat(filter.pointPixelScale)
            let rect = filter.contentRect
            guard scale > 0, rect.width > 0, rect.height > 0 else {
                self.finish(.failure(CocoaError(.fileReadUnknown)))
                return
            }
            let config = SCStreamConfiguration()
            config.showsCursor = false
            config.width = Int((rect.width * scale).rounded())
            config.height = Int((rect.height * scale).rounded())
            do {
                let image = try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:config)
                self.finish(.success(image))
            } catch { self.finish(.failure(error)) }
        }
    }
}
