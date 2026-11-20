"""Read-only lookup of shipped Sea Power reference text and game parameters."""
from __future__ import annotations

import re


def ini_sections(path):
    sections = {}
    section = {}
    try:
        text = path.read_text(encoding='utf-8-sig', errors='replace')
    except OSError:
        return sections
    for line in text.splitlines():
        line = line.strip()
        if line.startswith(('#', ';')):continue
        if line.startswith('[') and ']' in line:
            section = sections.setdefault(line[1:line.index(']')], {})
        elif '=' in line:
            key, value = line.split('=', 1)
            section[key.strip()] = value.strip()
    return sections


def alias(text):
    return re.sub(r'[^a-z0-9]+', '', text.casefold())


class GameReference:
    def __init__(self, original):
        self.root = original
        self.aliases = {}
        self.entries = {}
        self.ids = {}
        names = original / 'language_en'
        for folder, table in [('vessels','vessel_names'),('aircraft','aircraft_names'),('land_units','land_units_names')]:
            for key, entry in ini_sections(names / (table + '.ini')).items():
                labels = entry.get('Default', '').split(',')
                if labels[0]:self.add(folder, key, labels, entry.get('Type',''), entry.get('DefaultDescription',''),
                                     [value.split(',')[0] for name,value in entry.items() if name.startswith('Variant')])
        for key, value in ini_sections(names / 'ammunition_names.ini').get('AmmunitionNames', {}).items():
            columns = value.split(',', 3)
            if len(columns) >= 3:self.add('ammunition', key, columns[:2], columns[2], columns[3] if len(columns)==4 else '', [])

    def add(self, folder, key, labels, kind, description, variants):
        if not re.fullmatch(r'[A-Za-z0-9_.-]+', key):return
        identity = (folder, key)
        self.entries[identity] = dict(reference_id=key, name=labels[0], type=kind,
                                      description=description.replace('\\n','\n')[:1100])
        self.ids.setdefault(key, set()).add(identity)
        for label in [key, *labels, *variants]:
            index = alias(label)
            if index:self.aliases.setdefault(index, set()).add(identity)

    def reference_id(self, *labels, folders):
        """Resolve an observed label within its domain, without reading detail files."""
        for label in labels:
            if not label:continue
            matches = [identity for identity in self.aliases.get(alias(label), ()) if identity[0] in folders]
            if matches:
                # Do not fall back to a weaker label after finding an ambiguous class.
                if len(matches) != 1:return None
                _, key = matches[0]
                return key if len(self.ids[key]) == 1 else None
        return None

    def lookup(self, query):
        matches = self.ids.get(query) or self.aliases.get(alias(query), ())
        if len(matches) != 1:return None  # Do not silently choose another variant or weapon.
        identity = next(iter(matches))
        entry = self.entries[identity]
        folder, key = identity
        game = ini_sections(self.root / folder / (key + '.ini'))
        parameters = {k: v for section in game.values() for k,v in section.items()
                      if k in ('GuidanceType','TargetType','SecondaryTargetType','LandAttackCapability','UnitType')}
        return dict(entry, game_parameters=parameters)
