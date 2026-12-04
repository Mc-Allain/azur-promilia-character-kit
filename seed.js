// Sample data written to data/db.json on first run. Safe to delete from the UI.
const v = (k) => `<span class="var-chip" data-var="${k}">{${k}}</span>`;
const st = (c, s) => `<span class="status-chip" data-char="${c}" data-status="${s}">status</span>`;
const ref = (c, s) => `<span class="ref-chip" data-char="${c}"${s ? ` data-skill="${s}"` : ''}>ref</span>`;
const lv = (...vals) => vals;

module.exports = () => ({
  version: 1,
  characters: [
    {
      id: 'c_ember',
      name: 'Sample Ember',
      element: 'fire',
      type: 'Explosion',
      skillNames: { normal: 'Blazing Strikes', resonance: 'Cinder Mark', extreme: 'Inferno Bloom', innate: 'Kindled Heart' },
      overview: `Burst Fire DPS that sets up Fire Seals and cashes them in with ${ref('c_ember', 'sk_ember_ext')}.`,
      statuses: [
        {
          id: 'st_ignition',
          name: 'Ignition',
          description: `Gained when ${ref('c_ember', 'sk_ember_res')} hits an enemy. Lasts 10s.`,
        },
      ],
      skills: [
        {
          id: 'sk_ember_na',
          category: 'normal',
          subcategory: 'Normal Attack',
          variables: [
            { id: 'v1', key: 'hit1', label: '1st Hit DMG', values: lv('45%', '49.5%', '54%', '58.5%', '63%') },
            { id: 'v2', key: 'hit3', label: '3rd Hit DMG', values: lv('80%', '88%', '96%', '104%', '112%') },
          ],
          description: `Performs up to 3 consecutive strikes. The 1st hit deals ${v('hit1')} ATK as Fire DMG and the 3rd hit deals ${v('hit3')} ATK as Fire DMG.`,
          effects: [{ id: 'e1', purpose: 'damage', seal: 'none', sealElement: 'fire', statusId: '', text: '' }],
        },
        {
          id: 'sk_ember_charge',
          category: 'normal',
          subcategory: 'Charge Attack',
          variables: [
            { id: 'v3', key: 'charge', label: 'Charge DMG', values: lv('150%', '165%', '180%', '195%', '210%') },
            { id: 'v4', key: 'ign', label: 'Ignition Bonus', values: lv('20%', '22%', '24%', '26%', '28%') },
          ],
          description: `Hold to lunge forward, dealing ${v('charge')} ATK as Fire DMG.`,
          effects: [
            { id: 'e2', purpose: 'damage', seal: 'none', sealElement: 'fire', statusId: '', text: '' },
            {
              id: 'e3',
              purpose: 'buff',
              seal: 'none',
              sealElement: 'fire',
              statusId: 'st_ignition',
              text: `While in ${st('c_ember', 'st_ignition')}, Charge Attack DMG is increased by ${v('ign')}.`,
            },
          ],
        },
        {
          id: 'sk_ember_res',
          category: 'resonance',
          subcategory: 'Star Resonance Skill',
          variables: [{ id: 'v5', key: 'res', label: 'Skill DMG', values: lv('180%', '198%', '216%', '234%', '252%') }],
          description: `Hurls a burning sigil that deals ${v('res')} ATK as Fire DMG.`,
          effects: [
            { id: 'e4', purpose: 'damage', seal: 'provide', sealElement: 'fire', statusId: '', text: 'Applies a <b>Fire Seal</b> to the target on hit.' },
            { id: 'e5', purpose: 'buff', seal: 'none', sealElement: 'fire', statusId: '', text: `Grants ${st('c_ember', 'st_ignition')}.` },
          ],
        },
        {
          id: 'sk_ember_ext',
          category: 'extreme',
          subcategory: '',
          variables: [
            { id: 'v6', key: 'ext', label: 'Skill DMG', values: lv('420%', '462%', '504%', '546%', '588%') },
            { id: 'v7', key: 'sealb', label: 'Seal DMG Bonus', values: lv('30%', '33%', '36%', '39%', '42%') },
          ],
          description: `Unleashes a blooming explosion dealing ${v('ext')} ATK as Fire DMG to all nearby enemies.`,
          effects: [
            { id: 'e6', purpose: 'damage', seal: 'consume', sealElement: 'fire', statusId: '', text: `Consumes the target's Fire Seal, increasing this skill's DMG by ${v('sealb')}.` },
            { id: 'e7', purpose: 'damage', seal: 'none', sealElement: 'fire', statusId: 'st_ignition', text: `If cast during ${st('c_ember', 'st_ignition')}, the explosion triggers twice.` },
          ],
        },
        {
          id: 'sk_ember_innate',
          category: 'innate',
          subcategory: '',
          variables: [{ id: 'v8', key: 'fdmg', label: 'Fire DMG Bonus', values: lv('12%') }],
          description: `Fire DMG dealt is increased by ${v('fdmg')}.`,
          effects: [{ id: 'e8', purpose: 'buff', seal: 'none', sealElement: 'fire', statusId: '', text: '' }],
        },
      ],
      skillOrder: [
        { id: 'so1', options: [{ skillId: 'sk_ember_res', tags: ['important'] }], text: `Open with ${ref('c_ember', 'sk_ember_res')} to apply a Fire Seal and enter ${st('c_ember', 'st_ignition')}.` },
        { id: 'so2', options: [{ skillId: 'sk_ember_charge', tags: ['optional'] }, { skillId: 'sk_ember_na', tags: [] }], text: `Weave 1–2 ${ref('c_ember', 'sk_ember_charge')} while Ignition is active for the bonus damage, or basic attacks if you need to reposition.` },
        { id: 'so3', options: [{ skillId: 'sk_ember_ext', tags: ['important', 'if_available'] }], text: `Finish with ${ref('c_ember', 'sk_ember_ext')} to consume the Fire Seal.<hr>Tip: casting it during Ignition doubles the explosion.` },
      ],
    },
    {
      id: 'c_rime',
      name: 'Sample Rime',
      element: 'ice',
      type: 'Support',
      skillNames: { resonance: 'Glacial Ward', flash: 'Mirror Frost' },
      overview: `Defensive Ice support. Keeps the team alive with ${st('c_rime', 'st_frostguard')} and sets up Ice Seals.`,
      statuses: [
        { id: 'st_frostguard', name: 'Frostguard', description: `A barrier granted by ${ref('c_rime', 'sk_rime_res')}. Lasts 8s.` },
      ],
      skills: [
        {
          id: 'sk_rime_res',
          category: 'resonance',
          subcategory: 'Star Resonance Skill',
          variables: [
            { id: 'v9', key: 'heal', label: 'Healing (Max HP)', values: lv('8%', '8.8%', '9.6%', '10.4%', '11.2%') },
            { id: 'v10', key: 'shield', label: 'Shield (Max HP)', values: lv('12%', '13.2%', '14.4%', '15.6%', '16.8%') },
          ],
          description: `Restores HP equal to ${v('heal')} of Max HP for the active character and grants ${st('c_rime', 'st_frostguard')}.`,
          effects: [
            { id: 'e9', purpose: 'heal', seal: 'provide', sealElement: 'ice', statusId: '', text: 'Applies an <b>Ice Seal</b> to nearby enemies.' },
            { id: 'e10', purpose: 'buff', seal: 'none', sealElement: 'ice', statusId: '', text: `Frostguard absorbs DMG equal to ${v('shield')} of Max HP.` },
          ],
        },
        {
          id: 'sk_rime_link',
          category: 'resonance',
          subcategory: 'Starlink Attack',
          variables: [{ id: 'v11', key: 'link', label: 'Starlink DMG', values: lv('140%', '154%', '168%', '182%', '196%') }],
          description: `Enters briefly to deal ${v('link')} ATK as Ice DMG.`,
          effects: [{ id: 'e11', purpose: 'debuff', seal: 'consume', sealElement: 'ice', statusId: '', text: 'If the target has an Ice Seal, consumes it and Freezes the target for 2s.' }],
        },
        {
          id: 'sk_rime_jg',
          category: 'flash',
          subcategory: 'Just Parry/Just Guard',
          variables: [{ id: 'v12', key: 'red', label: 'ATK Reduction', values: lv('15%', '16%', '17%', '18%', '20%') }],
          description: `A perfect guard reflects frost, reducing the attacker's ATK by ${v('red')} for 6s.`,
          effects: [{ id: 'e12', purpose: 'debuff', seal: 'none', sealElement: 'ice', statusId: '', text: '' }],
        },
      ],
      skillOrder: [
        { id: 'so4', options: [{ skillId: 'sk_rime_res', tags: ['important'] }], text: `Cast ${ref('c_rime', 'sk_rime_res')} first — it heals, shields and lays the Ice Seal.` },
        { id: 'so5', options: [{ skillId: 'sk_rime_jg', tags: ['if_available'] }], text: `Hold for ${ref('c_rime', 'sk_rime_jg')} on the next enemy attack to debuff its ATK.` },
      ],
    },
  ],
  teams: [
    {
      id: 't_sample',
      name: 'Sample — Fire Burst',
      createdByName: 'sample_contributor', // sample owner with no account: only admins can edit
      members: ['c_rime', 'c_ember'],
      notes: `${ref('c_rime')} keeps the team safe with ${st('c_rime', 'st_frostguard')} while ${ref('c_ember')} cycles Fire Seals.`,
      // rotation: switch groups ("Start with" for the first), each with its own steps
      groups: [
        {
          id: 'g1', characterId: 'c_rime', note: 'Rime opens to shield the team before the burst.',
          steps: [
            { id: 'r1', options: [{ skillId: 'sk_rime_res', tags: ['important'] }], text: `Cast ${ref('c_rime', 'sk_rime_res')} to pre-shield with ${st('c_rime', 'st_frostguard')} and apply an Ice Seal.` },
          ],
        },
        {
          id: 'g2', characterId: 'c_ember', note: `Switching in triggers ${ref('c_rime', 'sk_rime_link')}, which consumes the Ice Seal and freezes the target.`,
          steps: [
            { id: 'r2', options: [{ skillId: 'sk_ember_res', tags: [] }], text: `Immediately cast ${ref('c_ember', 'sk_ember_res')} to apply a Fire Seal.` },
            { id: 'r3', options: [{ skillId: 'sk_ember_ext', tags: ['if_available'] }, { skillId: 'sk_ember_charge', tags: [] }], text: `Follow Ember's skill order through to ${ref('c_ember', 'sk_ember_ext')}; if it isn't ready, keep weaving Charge Attacks.` },
          ],
        },
        {
          id: 'g3', characterId: 'c_rime', note: `Swap back when ${st('c_rime', 'st_frostguard')} expires, then repeat.`,
          steps: [
            { id: 'r4', options: [{ skillId: 'sk_rime_jg', tags: ['optional'] }], text: 'Catch the next enemy attack with a Just Guard if you can.' },
          ],
        },
      ],
    },
  ],
});
