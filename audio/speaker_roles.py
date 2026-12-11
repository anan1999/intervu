"""Local two-speaker verification. The caller supplies session-only reference vectors."""
import numpy as np
import onnxruntime as ort


class VoiceMatcher:
    def __init__(self, model):
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        self.net = ort.InferenceSession(str(model), options, providers=["CPUExecutionProvider"])
        mel = lambda hz: 1127 * np.log1p(hz / 700)
        bins = mel(np.arange(257) * 16000 / 512)
        edges = np.linspace(mel(20), mel(8000), 82)
        left = (bins - edges[:-2, None]) / (edges[1:-1] - edges[:-2])[:, None]
        right = (edges[2:, None] - bins) / (edges[2:] - edges[1:-1])[:, None]
        self.filters = np.maximum(0, np.minimum(left, right)).astype(np.float32)
        self.window = np.hamming(400).astype(np.float32)

    def embedding(self, pcm):
        frames = np.lib.stride_tricks.sliding_window_view(pcm, 400)[::160]
        frames = (frames - frames.mean(axis=1, keepdims=True)) * 32768
        frames[:, 1:] -= .97 * frames[:, :-1]
        frames[:, 0] *= .03
        power = abs(np.fft.rfft(frames * self.window, n=512)) ** 2
        feat = np.log(np.maximum(power @ self.filters.T, 1e-6)).astype(np.float32)
        vec = self.net.run(None, {"feats": (feat - feat.mean(axis=0))[None]})[0].ravel()
        return vec / max(np.linalg.norm(vec), 1e-9)

    @staticmethod
    def voiced(pcm):
        size = len(pcm) // 320
        if not size:
            return pcm[:0]
        frames = pcm[:size * 320].reshape(-1, 320)
        power = np.mean(frames ** 2, axis=1)
        active = power > .003 ** 2
        if not np.any(active):
            return pcm[:0]
        # A steady fan or noise floor can exceed the volume gate for an entire
        # recording. Check only active frames so silence around it cannot pass.
        low, high = np.percentile(power[active], [10, 90])
        if high < 1.6 * low:
            return pcm[:0]
        # Skip only steady room tone. Rapidly varying quiet frames can be
        # another, softer speaker; retain them for the role agreement checks.
        lower, floor, upper = np.percentile(power, [3, 10, 18])
        if floor > .003**2 and upper < 1.7*lower and high > 5*floor:
            active &= power > 3*floor
        return frames[active].ravel()

    def enroll(self, pcm):
        signal = self.voiced(pcm)
        if len(signal) < 32000:
            raise ValueError("需要至少兩秒清晰語音，請重錄 / Record at least two seconds of clear speech.")
        return self.reference(signal).tolist()

    def reference(self, signal):
        rng = np.random.default_rng(0)
        noise = rng.standard_normal(len(signal)).astype(np.float32)
        rms = np.sqrt(np.mean(signal**2))
        # Keep the reference in the same embedding space while including an
        # example of how this voice sounds with a raised background level.
        center = 2*self.embedding(signal) + self.embedding(signal + .2*rms*noise)
        return center / max(np.linalg.norm(center), 1e-9)

    def compare_with_me(self, pcm, mine):
        """Only propose a reference from sustained, consistent, distinct speech."""
        signal = self.voiced(pcm)
        if len(signal) < 16000:
            return "unknown", None
        windows = np.linspace(0, len(signal)-16000, 1 + int(np.ceil((len(signal)-16000)/8000)), dtype=int)
        vectors = np.array([self.embedding(signal[i:i+16000]) for i in windows])
        scores = vectors @ mine
        if min(scores) >= .67:
            return "candidate", None
        if len(signal) >= 32000 and max(scores) < .45:
            reference = self.embedding(signal)
            if min(vectors @ reference) >= .60:
                return "unknown", self.reference(signal).tolist()
        return "unknown", None

    @staticmethod
    def foreground(pcm):
        """A second view of the phrase with stationary noise attenuated."""
        size, hop = 512, 256
        window = np.sqrt(np.hanning(size+1)[:-1])
        padded = np.pad(pcm, (hop, hop + (-len(pcm) % hop)))
        frames = np.lib.stride_tricks.sliding_window_view(padded, size)[::hop]
        spectrum = np.fft.rfft(frames*window)
        power = np.abs(spectrum)**2
        energy = power.sum(axis=1)
        quiet = energy <= np.percentile(energy, 15)
        noise = power[quiet].mean(axis=0)
        gain = np.maximum(.04, 1 - 1.8*noise/np.maximum(power, 1e-12))
        # A fan's strong low-frequency peaks can survive broadband suppression.
        # Apply a smooth high-pass only on this corroborating view.
        freq = np.fft.rfftfreq(size, 1/16000)
        gain *= freq**2/(freq**2+200**2)
        blocks = np.fft.irfft(spectrum*gain, n=size)*window
        result = np.zeros(len(padded))
        for i, block in enumerate(blocks):
            result[i*hop:i*hop+size] += block
        return result[hop:hop+len(pcm)].astype(np.float32)

    def panel_turn(self, pcm, candidate, interviewers):
        """Return a shared interviewer role. New voices need explicit human confirmation."""
        if not interviewers:
            return self.compare_with_me(pcm, candidate)
        if len(interviewers) == 1:
            known = self.role(pcm, {"candidate": candidate, "interviewer": interviewers[0]})
        else:
            known = self.panel_identity(pcm, (candidate, *interviewers))
        if known != "unknown":
            return known, None
        if len(interviewers) < 4:
            _, proposal = self.compare_with_me(pcm, candidate)
            if proposal is not None and all(np.dot(proposal, v) < .45 for v in interviewers):
                return "unknown", proposal
        return "unknown", None

    def panel_identity(self, pcm, voices):
        # Retain individual identities until all windows agree; a hand-off
        # between two interviewers must not become one attributed question.
        signal = self.voiced(pcm)
        if len(signal) < 16000:
            return "unknown"
        references = np.asarray(voices)
        whole = self.embedding(signal) @ references.T
        winner = np.argmax(whole)
        rivals = np.arange(len(voices)) != winner
        if whole[winner] < .60 or whole[winner] - max(whole[rivals]) < .20:
            return "unknown"
        for width in (16000, 32000):
            length = min(width, len(signal))
            starts = np.linspace(0, len(signal)-length,
                                 1 + int(np.ceil((len(signal)-length)/(length/2))), dtype=int)
            scores = np.array([self.embedding(signal[i:i+length]) @ references.T for i in starts])
            leads = scores[:, winner] - np.max(scores[:, rivals], axis=1)
            if min(leads) < .06 or np.median(leads) < .20:
                return "unknown"
            # A noisy mixture may lead every rival without matching anyone
            # well. Require absolute support in the phrase or its long windows.
            if (width == 32000 and max(whole[rivals]) >= .30 and whole[winner] < .72
                    and np.median(scores[:, winner]) < .62):
                return "unknown"
            if length == len(signal):
                break
        return "candidate" if winner == 0 else "interviewer"

    def role(self, pcm, refs):
        chosen = self.identify(pcm, refs)
        if chosen == "unknown" or len(pcm) < 32000:
            return chosen
        frames = pcm[:len(pcm)//320*320].reshape(-1, 320)
        power = np.mean(frames**2, axis=1)
        floor = np.percentile(power, 10)
        if floor < .009**2 or floor < .025*np.mean(power):
            return chosen
        # An adaptive volume gate can discard a quieter speaker under a fan.
        # Recheck both ends in the filtered audio before assigning the whole turn.
        foreground = self.voiced(self.foreground(pcm))
        if len(foreground) < 16000:
            return "unknown"
        other = "interviewer" if chosen == "candidate" else "candidate"
        contrast = np.asarray(refs[chosen]) - refs[other]
        for end in (foreground[:16000], foreground[-16000:]):
            if self.embedding(end) @ contrast < -.10:
                return "unknown"
        return chosen

    def identify(self, pcm, refs):
        signal = self.voiced(pcm)
        if len(signal) < 16000:
            return "unknown"
        # Require agreement across windows; a speaker change must not label a whole clip.
        length = min(len(signal), 32000)
        edges = np.linspace(0, len(signal)-length, 1 + int(np.ceil((len(signal)-length)/16000)), dtype=int)
        role_names = ("candidate", "interviewer")
        references = np.array([refs[name] for name in role_names])
        scores = np.array([self.embedding(signal[start:start+length]) @ references.T for start in edges])
        winner = int(np.argmax(scores[0]))
        other = 1-winner
        margins = scores[:, winner] - scores[:, other]
        if np.min(margins) < .08:
            return "unknown"
        usual = np.min(margins) >= .20 and np.min(scores[:, winner]) >= .62
        if len(signal) <= 32000:
            return role_names[winner] if usual else "unknown"

        local_scores = np.array([self.embedding(signal[i:i+16000]) @ references.T
                                 for i in range(0, len(signal)-16000+1, 8000)])
        local_margins = local_scores[:, winner] - local_scores[:, other]
        if usual and np.all(local_margins >= .20) and np.all(
                (local_margins >= .35) | (local_scores[:, winner] >= .60)):
            return role_names[winner]

        # Short phonetic windows can be a weak match even for the right voice.
        # Accept only if both time scales agree throughout and the full phrase
        # independently matches the reference with a clear lead.
        if (np.min(margins) >= .12 and np.min(local_margins) >= .15 and np.median(local_margins) >= .35
                and np.max(local_scores[:, other]) < .30):
            whole = self.embedding(signal) @ references.T
            if (whole[winner] >= .72 and whole[winner]-whole[other] >= .40
                    or (whole[winner] >= .58 and np.max(scores[:, other]) < .20
                        and np.min(scores[:, winner]) >= .45)):
                return role_names[winner]
        # Do not rescue a clip containing local evidence for the opposite
        # speaker. Compare the independently filtered phrase to both references.
        if (np.min(local_margins) >= .06 and np.median(local_margins) >= .20
                and np.max(local_scores[:, other]) < .28):
            foreground = self.voiced(self.foreground(pcm))
            if len(foreground) >= 32000:
                corroboration = self.embedding(foreground) @ references.T
                raw = self.embedding(signal) @ references.T
                if (raw[winner] >= .44 and raw[other] < .17
                        and corroboration[winner] >= .53
                        and corroboration[winner]-corroboration[other] >= .37):
                    return role_names[winner]
                if raw[winner] >= .46 and corroboration[winner] >= .49:
                    for start in np.linspace(0, len(foreground)-16000, 4, dtype=int):
                        pair = self.embedding(foreground[start:start+16000]) @ references.T
                        if pair[other] >= .23 or pair[winner]-pair[other] < .22:
                            break
                    else:
                        return role_names[winner]
        return "unknown"
