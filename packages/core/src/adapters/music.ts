import { nodeOptions } from '../options';
import { choose, defined, joined, promptOf, sampled, seedOf, settle, textsOf, type Adapter } from './shared';

// A song (app/music.py checked(), `POST /api/music/takes`): the style (`caption`) and the lyrics, connected text first
// and then the node's own (its prompt, and its `lyrics` param). Without lyrics Studio makes an instrumental. The
// length and the engine's sampling settings are sent where the node sets them; Studio's defaults otherwise.
export const musicAdapter: Adapter = (node, inputs, caps) => {
  const caption = promptOf(node, inputs, 'caption');
  const own = node.params['lyrics'];
  const lyrics = joined([...textsOf(inputs, 'lyrics'), typeof own === 'string' ? own : '']);
  const { params, ranges, chars } = nodeOptions('music', caps, false, node.params);
  const over = (text: string, port: string, what: string) => {
    const limit = chars[port];
    return limit !== undefined && text.length > limit ? [`At most ${limit} characters of ${what}`] : [];
  };
  const errors = [
    ...(caps.music === undefined ? ['Studio did not say whether it can make songs'] : []),
    ...(caption === '' ? ['Describe the style of the song or connect a Text node'] : []),
    ...over(caption, 'caption', 'style'),
    ...over(lyrics, 'lyrics', 'lyrics'),
  ];
  return settle({ engine: choose(node, 'engine', params['engine']), seed: seedOf(node), ...sampled(node, ranges) }, errors, ({ engine, seed, ...rest }) => ({
    kind: 'music',
    target: 'music',
    params: { caption, ...(lyrics === '' ? {} : { lyrics }), engine, seed, ...defined(rest) },
  }));
};
