"""Read the text of the active stock player's published briefing pane, not its layout."""
import re
from xml.etree import ElementTree as ET

MAX_PANE_BYTES = 128 * 1024
MAX_BRIEFING_UNITS = 8192


def pane_text(data):
    # Most stock panes are XAML fragments. The game supplies these namespaces when
    # loading them. Here they only let XML parse; nothing instantiates the markup.
    text = re.sub(r'^\s*<\?xml\s[^?]*\?>', '', data.decode('utf-8-sig'), count=1)
    root = ET.fromstring('<root xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" '
                         'xmlns:noesis="clr-namespace:NoesisGUIExtensions;assembly=Noesis.GUI.Extensions">'
                         + text + '</root>')

    def local(node):return node.tag.rsplit('}',1)[-1]

    def inline(node):
        tag=local(node)
        if tag=='LineBreak':return '\n'
        if tag not in ('TextBlock','TextBlock.Inlines','Run','Span','Bold','Italic','Underline'):return ''
        if 'Text' in node.attrib:
            value=node.attrib['Text']
            return value if not value.startswith('{') else ''  # no bindings or resource lookup
        return (re.sub(r'\s+',' ',node.text or '') + ''.join(
            inline(child)+re.sub(r'\s+',' ',child.tail or '') for child in node))

    blocks=[]
    for node in root.iter():
        if local(node)!='TextBlock':continue
        block='\n'.join(' '.join(line.split()) for line in inline(node).splitlines()).strip()
        if block:blocks.append(block)
    result='\n\n'.join(blocks)
    return result if result and len(result.encode('utf-16-le'))<=MAX_BRIEFING_UNITS else None


def load_published_briefing(original, panes):
    """Try the active-language pane, then English. The bridge admits stock-relative XML paths."""
    if original is None:return None
    original=original.resolve()
    for pane in panes:
        try:
            path=(original/pane).resolve()
            if not path.is_relative_to(original) or not path.is_file():continue
            with path.open('rb') as handle:data=handle.read(MAX_PANE_BYTES+1)
            if len(data)<=MAX_PANE_BYTES and (text := pane_text(data)):return text
        except (OSError,ValueError,RuntimeError,ET.ParseError):
            continue  # unreadable/unsupported pane; other opening text still applies
    return None


def opening_briefing(briefing, published):
    """Keep the old primary feed and label independently available opening text."""
    source=briefing['source'] if briefing.get('known') else None
    text=''.join(briefing['text_chunks']) if source else None
    desc=''.join(briefing.get('scenario_description_chunks',()))
    orders=''.join(briefing.get('initial_orders_chunks',()))
    fields=dict(scenario_description=desc or (text if source=='published_scenario_description' else None),
                published_briefing=published,initial_orders=orders or (text if source=='native_start_orders' else None),
                briefing=text,briefing_source=source)
    return {key:value for key,value in fields.items() if value is not None}
