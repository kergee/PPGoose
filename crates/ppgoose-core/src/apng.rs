use anyhow::Result;
use image::AnimationDecoder;
use std::io::Cursor;

pub fn is_animated(data: &[u8]) -> Result<bool> {
    Ok(png::Decoder::new(Cursor::new(data))
        .read_info()?
        .info()
        .animation_control
        .is_some())
}

pub fn to_gif(data: &[u8]) -> Result<Vec<u8>> {
    let reader = png::Decoder::new(Cursor::new(data)).read_info()?;
    let control = reader
        .info()
        .animation_control
        .ok_or_else(|| anyhow::anyhow!("不是 APNG 动画"))?;
    anyhow::ensure!(control.num_plays <= 65536, "GIF 无法表达该 APNG 循环次数");
    let decoder = image::codecs::png::PngDecoder::new(Cursor::new(data))?.apng()?;
    // image composites APNG blend/disposal rectangles into full canvas frames.
    let frames = decoder.into_frames().collect_frames()?;
    anyhow::ensure!(!frames.is_empty(), "APNG 没有动画帧");
    let (w, h) = frames[0].buffer().dimensions();
    let mut output = Vec::new();
    {
        let mut encoder =
            gif::Encoder::new(&mut output, u16::try_from(w)?, u16::try_from(h)?, &[])?;
        match control.num_plays {
            0 => encoder.set_repeat(gif::Repeat::Infinite)?,
            1 => {}
            plays => encoder.set_repeat(gif::Repeat::Finite((plays - 1) as u16))?,
        }
        let mut elapsed_ms = 0.0f64;
        let mut written_ticks = 0u64;
        for source in frames {
            let (n, d) = source.delay().numer_denom_ms();
            elapsed_ms += f64::from(n) / f64::from(d);
            let end_ticks = (elapsed_ms / 10.0).round() as u64;
            let delay = end_ticks.saturating_sub(written_ticks).max(1);
            written_ticks += delay;
            let mut rgba = source.into_buffer().into_raw();
            for pixel in rgba.chunks_exact_mut(4) {
                pixel[3] = if pixel[3] < 128 { 0 } else { 255 };
            }
            let mut frame = gif::Frame::from_rgba_speed(w as u16, h as u16, &mut rgba, 10);
            frame.delay = u16::try_from(delay)?;
            frame.dispose = gif::DisposalMethod::Background;
            encoder.write_frame(&frame)?;
        }
    }
    // Compression and target-size search run once in the shared GIF pipeline.
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample(plays: u32) -> Vec<u8> {
        let mut bytes = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut bytes, 2, 1);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            enc.set_animated(2, plays).unwrap();
            let mut writer = enc.write_header().unwrap();
            writer.set_frame_delay(3, 100).unwrap();
            writer
                .write_image_data(&[255, 0, 0, 255, 0, 0, 0, 0])
                .unwrap();
            writer.set_frame_delay(7, 100).unwrap();
            writer
                .write_image_data(&[0, 0, 0, 0, 0, 255, 0, 255])
                .unwrap();
        }
        bytes
    }
    #[test]
    fn conversion_preserves_frames_delays_loops_and_clears_transparency() {
        for plays in [0, 1, 3] {
            let input = sample(plays);
            let result = crate::compress_bytes(
                &input,
                &crate::EncodingOptions {
                    convert_apng_to_gif: true,
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(result.output_format, crate::ImageFormat::Gif);
            let mut reader = gif::DecodeOptions::new()
                .read_info(Cursor::new(&result.bytes))
                .unwrap();
            assert_eq!(
                reader.repeat(),
                if plays == 0 {
                    gif::Repeat::Infinite
                } else {
                    gif::Repeat::Finite((plays - 1) as u16)
                }
            );
            let mut delays = Vec::new();
            while let Some(f) = reader.read_next_frame().unwrap() {
                delays.push(f.delay);
            }
            assert_eq!(delays, [3, 7]);
            let frames = image::codecs::gif::GifDecoder::new(Cursor::new(&result.bytes))
                .unwrap()
                .into_frames()
                .collect_frames()
                .unwrap();
            assert_eq!(frames[1].buffer().get_pixel(0, 0)[3], 0);
            assert_eq!(frames[1].buffer().get_pixel(1, 0)[1], 255);
        }
    }
    #[test]
    fn fractional_delays_do_not_accumulate_rounding_drift() {
        let mut input = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut input, 1, 1);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            enc.set_animated(26, 0).unwrap();
            let mut writer = enc.write_header().unwrap();
            for i in 0..26 {
                writer.set_frame_delay(154, 1000).unwrap();
                writer.write_image_data(&[i as u8 * 8, 0, 0, 255]).unwrap();
            }
        }
        let output = to_gif(&input).unwrap();
        let mut reader = gif::DecodeOptions::new()
            .read_info(Cursor::new(output))
            .unwrap();
        let mut total = 0u32;
        let mut count = 0;
        while let Some(frame) = reader.read_next_frame().unwrap() {
            total += u32::from(frame.delay) * 10;
            count += 1;
        }
        assert_eq!(count, 26);
        assert_eq!(total, 4000);
    }
    #[test]
    fn default_keeps_apng_and_conversion_obeys_target_and_resize() {
        let input = sample(0);
        assert_eq!(
            crate::compress_bytes(&input, &Default::default())
                .unwrap()
                .output_format,
            crate::ImageFormat::Png
        );
        assert_eq!(
            crate::ImageFormat::from_path(std::path::Path::new("x.apng")),
            Some(crate::ImageFormat::Png)
        );
        let out = crate::compress_bytes(
            &input,
            &crate::EncodingOptions {
                convert_apng_to_gif: true,
                max_edge: Some(1),
                target_size_kb: Some(1),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(out.resized);
        assert_eq!(out.width, 1);
        assert!(out.bytes.len() <= 1024);
    }
}
