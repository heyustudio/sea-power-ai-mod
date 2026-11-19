import { AcmiParser } from '/acmi-viewer/src/parser/acmi.js';
import { makeDecompressor, readStream } from '/acmi-viewer/src/chunk/decompress.js';

// Sea Power writes CallSign instead of Pilot. Keep the upstream playback
// data model and use the callsign for its display label when nothing else did.
class SeaPowerParser extends AcmiParser {
  line(buf, start, end) {
    if (!this.lineCount && !/^FileType=text\/acmi\/tacview\s*$/i.test(this.decoder.decode(buf.subarray(start, end)))) {
      throw new Error('Not a Tacview text recording.');
    }
    const first = !this.frameCount;
    super.line(buf, start, end);
    if (first && this.frameCount) this.start = this.time;
  }

  props(buf, start, end, object) {
    super.props(buf, start, end, object);
    if (object && !object.pilot) {
      const value = this.decoder.decode(buf.subarray(start, end)).match(/(?:^|[^\\]),CallSign=((?:\\.|[^,\\])*)/);
      if (value) object.pilot = value[1].replace(/\\(.)/g, '$1');
    }
  }
}

self.onmessage = async ({ data: file }) => {
  try {
    const parser = new SeaPowerParser();
    let container;
    for await (const chunk of readStream(file.stream())) {
      container ??= makeDecompressor(chunk, (data) => {
        if (parser.bytes + data.length > 128 * 1024 * 1024) throw new Error('Recording exceeds 128 MiB unpacked.');
        parser.push(data);
      }, (error) => { throw error; });
      // Avoid feeding an entire compressed archive into one inflate call.
      for (let i = 0; i < chunk.length; i += 8192) container.push(chunk.subarray(i, i + 8192), false);
    }
    container?.push(new Uint8Array(), true);
    const result = parser.finish();
    if (!result.meta.frameCount || !result.meta.sampleCount) throw new Error('No positioned objects in the recording.');
    result.meta.start = Math.max(0, parser.start);
    postMessage(result, Object.values(result.arrays).map((array) => array.buffer));
  } catch (error) {
    postMessage({ error: error.message || 'Could not parse this recording.' });
  }
};
