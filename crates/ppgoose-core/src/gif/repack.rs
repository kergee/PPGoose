//! Rate selection for the GIF that would otherwise be returned.
//! Only image data and unused local palette tails may change. Keep the original
//! extensions, screen descriptor, frame rectangles and disposal instructions.
use anyhow::{anyhow, ensure, Result};
use gif::streaming_decoder::{Block, Decoded, OutputBuffer, StreamingDecoder};

pub(super) fn optimize(data: &[u8], quality: u8) -> Result<Vec<u8>> {
    let mut decoder = StreamingDecoder::new();
    let mut output = Vec::with_capacity(data.len());
    let mut lzw = Lzw::new();
    let mut pixels = Vec::new();
    let mut offset = 0;
    let mut copied = 0;
    let mut start = 0;
    let mut count = 0;
    let mut frame = gif::Frame::default();
    let mut global = Box::<[u8]>::default();
    let mut canvas = Canvas::default();
    let mut mask = Vec::new();
    // Balanced and Detail must be pixel-exact relative to the selected GIF.
    let tolerance = if quality == 0 {
        0
    } else {
        (80 - quality.clamp(48, 80)) / 4
    };
    loop {
        ensure!(offset < data.len(), "Missing GIF trailer");
        let (used, event) = decoder.update(
            &data[offset..],
            &mut OutputBuffer::Slice(&mut pixels[count..]),
        )?;
        offset += used;
        match event {
            Decoded::GlobalPalette(table) => global = table,
            Decoded::FrameMetadata(_) => {
                // The decoder has consumed the minimum code size and the
                // length byte of the first image data sub-block.
                start = offset
                    .checked_sub(2)
                    .ok_or_else(|| anyhow!("Bad GIF offset"))?;
                frame = decoder.current_frame().clone();
                ensure!(
                    decoder.width().checked_sub(frame.left) >= Some(frame.width)
                        && decoder.height().checked_sub(frame.top) >= Some(frame.height),
                    "Invalid GIF rectangle"
                );
                let size = usize::from(frame.width) * usize::from(frame.height);
                // Match the GIF reader's default 50 MB per-frame allocation limit.
                ensure!(
                    (1..=50_000_000).contains(&size),
                    "GIF frame outside optimization budget"
                );
                pixels.resize(size + 1, 0);
                count = 0;
            }
            Decoded::BytesDecoded(n) => {
                count += n.get();
                ensure!(count < pixels.len(), "Excess GIF pixels");
            }
            Decoded::DataEnd => {
                ensure!(
                    count + 1 == pixels.len() && data[offset - 1] == 0,
                    "Invalid GIF image data"
                );
                let indices = &pixels[..count];
                let max = indices.iter().copied().max().unwrap();
                let mut depth = code_size(max);
                if let Some(table) = &frame.palette {
                    let last = max.max(frame.transparent.unwrap_or(0));
                    let colors = (usize::from(last) + 1).max(2).next_power_of_two();
                    if colors * 3 < table.len() {
                        let flags = start
                            .checked_sub(table.len() + 1)
                            .ok_or_else(|| anyhow!("Bad GIF palette"))?;
                        ensure!(
                            flags >= copied && data[flags + 1..start] == table[..],
                            "Bad GIF palette offset"
                        );
                        output.extend_from_slice(&data[copied..flags]);
                        output.push((data[flags] & 0xf8) | (colors.ilog2() as u8 - 1));
                        output.extend_from_slice(&table[..colors * 3]);
                        copied = start;
                    }
                }
                let table = frame.palette.as_deref().unwrap_or(&global);
                let mut cost = offset - start;
                lzw.winner.clear();
                lzw.try_encode(indices, depth, &mut cost);
                let mut selected = indices;
                if let Some(masked) = canvas.mask(&frame, indices, table, tolerance, &mut mask) {
                    let masked_depth = code_size(masked.iter().copied().max().unwrap());
                    let before = cost;
                    lzw.try_encode(masked, masked_depth, &mut cost);
                    if cost < before {
                        depth = masked_depth;
                        selected = masked;
                    }
                }
                canvas.commit(&frame, selected, table, decoder.width(), decoder.height())?;
                if !lzw.winner.is_empty() {
                    output.extend_from_slice(&data[copied..start]);
                    output.push(depth);
                    for block in lzw.winner.chunks(255) {
                        output.push(block.len() as u8);
                        output.extend_from_slice(block);
                    }
                    output.push(0);
                    copied = offset;
                }
            }
            Decoded::BlockStart(Block::Trailer) => break,
            _ => {}
        }
    }
    output.extend_from_slice(&data[copied..]);
    Ok(output)
}

fn code_size(max: u8) -> u8 {
    (8 - max.leading_zeros() as u8).max(2)
}

#[derive(Default)]
struct Canvas {
    width: usize,
    pixels: Vec<[u8; 4]>,
}

impl Canvas {
    // Only borrow known opaque pixels. Never propagate a decision from a
    // rejected candidate: compare each update to the actual displayed color.
    fn mask<'a>(
        &self,
        frame: &gif::Frame,
        indices: &[u8],
        table: &[u8],
        tolerance: u8,
        masked: &'a mut Vec<u8>,
    ) -> Option<&'a [u8]> {
        let transparent = frame.transparent?;
        if self.pixels.is_empty() || frame.interlaced || frame.dispose != gif::DisposalMethod::Keep
        {
            return None;
        }
        masked.clear();
        let mut changed = 0;
        for (y, row) in indices.chunks(usize::from(frame.width)).enumerate() {
            let start = (usize::from(frame.top) + y) * self.width + usize::from(frame.left);
            let prev = self.pixels.get(start..start + row.len())?;
            for (&index, p) in row.iter().zip(prev) {
                let i = usize::from(index) * 3;
                if index != transparent
                    && p[3] != 0
                    && p[0].abs_diff(*table.get(i)?) <= tolerance
                    && p[1].abs_diff(*table.get(i + 1)?) <= tolerance
                    && p[2].abs_diff(*table.get(i + 2)?) <= tolerance
                {
                    masked.push(transparent);
                    changed += 1;
                } else {
                    masked.push(index);
                }
            }
        }
        // Avoid a second dictionary search for just a few isolated matches.
        (changed > indices.len() / 1000).then_some(masked)
    }

    fn commit(
        &mut self,
        frame: &gif::Frame,
        indices: &[u8],
        table: &[u8],
        w: u16,
        h: u16,
    ) -> Result<()> {
        if frame.interlaced || frame.dispose != gif::DisposalMethod::Keep {
            self.pixels.clear();
            return Ok(());
        }
        self.width = usize::from(w);
        let size = self.width * usize::from(h);
        // Cap the additional RGBA canvas at 64 MiB; LZW trials still apply.
        if size > 16_777_216 {
            return Ok(());
        }
        self.pixels.resize(size, [0; 4]);
        for (y, row) in indices.chunks(usize::from(frame.width)).enumerate() {
            let start = (usize::from(frame.top) + y) * self.width + usize::from(frame.left);
            for (&index, pixel) in row.iter().zip(&mut self.pixels[start..]) {
                if Some(index) != frame.transparent {
                    let i = usize::from(index) * 3;
                    ensure!(i + 2 < table.len(), "Invalid GIF index");
                    *pixel = [table[i], table[i + 1], table[i + 2], 255];
                }
            }
        }
        Ok(())
    }
}

// Each dictionary entry packs (12-bit prefix, 8-bit literal, 12-bit
// extension). A valid extension is nonzero, so zero means an empty slot.
struct Lzw {
    slots: Vec<u32>,
    trial: Vec<u8>,
    winner: Vec<u8>,
}

impl Lzw {
    fn new() -> Self {
        Self {
            slots: vec![0; 8192],
            trial: Vec::new(),
            winner: Vec::new(),
        }
    }

    fn try_encode(&mut self, indices: &[u8], depth: u8, cost: &mut usize) {
        // Clearing before a code-width increase helps noisy regions. Long
        // repeating patterns benefit from keeping the full dictionary.
        // With 4096 entries we freeze the full dictionary until frame end.
        for limit in [4096, 2047, 511] {
            if limit < 4096 && (depth < 5 || indices.len() < limit as usize - (1 << depth)) {
                continue;
            }
            self.encode(indices, depth, limit, *cost);
            let n = self.trial.len();
            let size = 2 + n + n.div_ceil(255);
            if size < *cost {
                *cost = size;
                std::mem::swap(&mut self.winner, &mut self.trial);
            }
        }
    }

    fn encode(&mut self, indices: &[u8], depth: u8, limit: u32, bound: usize) {
        self.trial.clear();
        self.slots.fill(0);
        let clear = 1u32 << depth;
        let mut next = clear + 2;
        let mut width = depth + 1;
        let mut bits = Bits::default();
        bits.write(clear, width, &mut self.trial);
        let mut prefix = u32::from(indices[0]);
        for &index in &indices[1..] {
            let key = (prefix << 8) | u32::from(index);
            let mut pos = (key.wrapping_mul(0x9e3779b9) >> 19) as usize;
            while self.slots[pos] != 0 && self.slots[pos] >> 12 != key {
                pos = (pos + 1) & 8191;
            }
            if self.slots[pos] != 0 {
                prefix = self.slots[pos] & 4095;
                continue;
            }
            bits.write(prefix, width, &mut self.trial);
            if self.trial.len() >= bound {
                return;
            }
            // The decoder learns the previous extension on reading this code.
            if next == 1 << width && width < 12 {
                width += 1;
            }
            if next == limit && limit < 4096 {
                bits.write(clear, width, &mut self.trial);
                self.slots.fill(0);
                width = depth + 1;
                next = clear + 2;
            } else if next < 4096 {
                self.slots[pos] = (key << 12) | next;
                next += 1;
            }
            prefix = u32::from(index);
        }
        bits.write(prefix, width, &mut self.trial);
        if next == 1 << width && width < 12 {
            width += 1;
        }
        bits.write(clear + 1, width, &mut self.trial);
        if bits.used != 0 {
            self.trial.push(bits.pending as u8);
        }
    }
}

#[derive(Default)]
struct Bits {
    pending: u32,
    used: u8,
}

impl Bits {
    fn write(&mut self, code: u32, width: u8, out: &mut Vec<u8>) {
        self.pending |= code << self.used;
        self.used += width;
        while self.used >= 8 {
            out.push(self.pending as u8);
            self.pending >>= 8;
            self.used -= 8;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::borrow::Cow;

    #[test]
    fn frame_reuse_tracks_displayed_colors_across_palette_changes() {
        use image::AnimationDecoder;
        let mut input = Vec::new();
        {
            let mut enc = gif::Encoder::new(&mut input, 128, 64, &[]).unwrap();
            enc.set_repeat(gif::Repeat::Finite(2)).unwrap();
            // More than 256 distinct colors across the animation. Each change
            // is small, but accumulated motion must eventually be painted.
            for step in [0, 0, 4, 8, 12, 16] {
                let palette = (0..=255u8).flat_map(|i| [i, step, 255 - i]).collect();
                let pixels = (0..8192).map(|i| ((i * 41 + i / 9) % 255) as u8).collect();
                enc.write_frame(&gif::Frame {
                    width: 128,
                    height: 64,
                    delay: u16::from(step) + 1,
                    dispose: gif::DisposalMethod::Keep,
                    transparent: Some(255),
                    palette: Some(palette),
                    buffer: Cow::Owned(pixels),
                    ..Default::default()
                })
                .unwrap();
            }
        }
        let decode = |data: &[u8]| {
            image::codecs::gif::GifDecoder::new(std::io::Cursor::new(data))
                .unwrap()
                .into_frames()
                .collect_frames()
                .unwrap()
        };
        let original = decode(&input);
        let balanced = optimize(&input, 80).unwrap();
        let compact = optimize(&input, 60).unwrap();
        assert!(compact.len() < balanced.len() && balanced.len() < input.len());
        for (out, bound) in [(&balanced, 0), (&compact, 5)] {
            assert!(super::super::same_timeline(&input, out).unwrap());
            for (a, b) in original.iter().zip(decode(out)) {
                for (x, y) in a.buffer().pixels().zip(b.buffer().pixels()) {
                    assert_eq!(x[3], y[3]);
                    assert!((0..3).all(|k| x[k].abs_diff(y[k]) <= bound));
                }
            }
        }
    }

    #[test]
    fn reuse_respects_rectangle_and_invalidates_unknown_backgrounds() {
        let mut canvas = Canvas::default();
        let mut masked = Vec::new();
        let mut frame = gif::Frame {
            width: 2,
            height: 1,
            left: 1,
            top: 2,
            dispose: gif::DisposalMethod::Keep,
            transparent: Some(0),
            ..Default::default()
        };
        let table = [0, 0, 0, 1, 1, 1];
        canvas.commit(&frame, &[1, 0], &table, 3, 3).unwrap();
        assert_eq!(
            canvas.mask(&frame, &[1, 1], &table, 5, &mut masked),
            Some([0, 1].as_slice())
        );
        frame.dispose = gif::DisposalMethod::Background;
        canvas.commit(&frame, &[1, 1], &table, 3, 3).unwrap();
        frame.dispose = gif::DisposalMethod::Keep;
        assert!(canvas
            .mask(&frame, &[1, 1], &table, 5, &mut masked)
            .is_none());
    }

    #[test]
    fn code_width_transitions_resets_and_end_codes_roundtrip() {
        let mut lzw = Lzw::new();
        let mut options = gif::DecodeOptions::new();
        options.check_lzw_end_code(true);
        let mut random = 7u32;
        for depth in 2..=8 {
            let pixels: Vec<_> = (0..40000)
                .map(|_| {
                    random = random.wrapping_mul(1664525).wrapping_add(1013904223);
                    (random >> (32 - depth)) as u8
                })
                .collect();
            for limit in [511, 1023, 2047, 4095, 4096] {
                for len in [1, 3, 255, 256, 257, 40000] {
                    lzw.encode(&pixels[..len], depth, limit, usize::MAX);
                    let mut bytes = vec![depth];
                    bytes.extend_from_slice(&lzw.trial);
                    let mut frame = gif::Frame {
                        width: len as u16,
                        height: 1,
                        buffer: Cow::Owned(bytes),
                        ..Default::default()
                    };
                    gif::streaming_decoder::FrameDecoder::new(options.clone())
                        .decode_lzw_encoded_frame(&mut frame)
                        .unwrap();
                    assert_eq!(frame.buffer.as_ref(), &pixels[..len]);
                }
            }
        }
    }

    #[test]
    fn shrinks_unused_local_palette_without_losing_extensions_or_disposal() {
        let mut input = Vec::new();
        {
            let mut enc = gif::Encoder::new(&mut input, 40, 30, &[0; 6]).unwrap();
            enc.set_repeat(gif::Repeat::Finite(3)).unwrap();
            enc.write_raw_extension(gif::AnyExtension(0xfe), &[b"keep me"])
                .unwrap();
            for (delay, dispose) in [
                (3, gif::DisposalMethod::Background),
                (29, gif::DisposalMethod::Previous),
            ] {
                enc.write_frame(&gif::Frame {
                    width: 40,
                    height: 30,
                    delay,
                    dispose,
                    transparent: Some(7),
                    palette: Some((0..768).map(|x| x as u8).collect()),
                    buffer: Cow::Owned((0..1200).map(|x| (x % 3) as u8).collect()),
                    ..Default::default()
                })
                .unwrap();
            }
        }
        let out = optimize(&input, 80).unwrap();
        assert!(out.len() + 1400 < input.len());
        assert!(out.windows(7).any(|w| w == b"keep me"));
        assert!(super::super::same_timeline(&input, &out).unwrap());
        let mut src = gif::DecodeOptions::new().read_info(&input[..]).unwrap();
        let mut dst = gif::DecodeOptions::new().read_info(&out[..]).unwrap();
        while let Some(a) = src.read_next_frame().unwrap() {
            let b = dst.read_next_frame().unwrap().unwrap();
            assert_eq!(a.dispose, b.dispose);
            assert_eq!(a.transparent, b.transparent);
            assert_eq!(b.palette.as_ref().unwrap().len(), 24);
            assert_eq!(a.buffer, b.buffer);
        }
    }
}
