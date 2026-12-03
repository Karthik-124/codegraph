// Even "<think>" can arrive across several network chunks. Keep possible tag
// prefixes until the next chunk so hidden reasoning cannot flash in the chat.
export function createReasoningFilter() {
  const openingTags = ['<think>', '<thinking>'];
  let buffer = '';
  let closingTag = null;

  function prefixLength(text, tags) {
    let length = 0;
    for (const tag of tags) {
      for (let i = 1; i < tag.length; i++) {
        if (text.endsWith(tag.slice(0, i))) length = Math.max(length, i);
      }
    }
    return length;
  }

  return {
    write(chunk) {
      buffer += chunk;
      let visible = '';
      while (buffer) {
        if (closingTag) {
          const end = buffer.indexOf(closingTag);
          if (end === -1) {
            const keep = prefixLength(buffer, [closingTag]);
            buffer = keep ? buffer.slice(-keep) : '';
            break;
          }
          buffer = buffer.slice(end + closingTag.length);
          closingTag = null;
        } else {
          const next = openingTags
            .map((tag) => ({ tag, index: buffer.indexOf(tag) }))
            .filter(({ index }) => index !== -1)
            .sort((a, b) => a.index - b.index)[0];
          if (next) {
            visible += buffer.slice(0, next.index);
            buffer = buffer.slice(next.index + next.tag.length);
            closingTag = next.tag.replace('<', '</');
          } else {
            const keep = prefixLength(buffer, openingTags);
            visible += buffer.slice(0, buffer.length - keep);
            buffer = keep ? buffer.slice(-keep) : '';
            break;
          }
        }
      }
      return visible;
    },
    end() {
      const visible = closingTag ? '' : buffer;
      buffer = '';
      return visible;
    },
  };
}
