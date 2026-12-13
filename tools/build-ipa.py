# Builds data/ipa-us.txt: American English IPA for ~125,000 words from the CMU Pronouncing Dictionary
# (BSD-style licence, see data/LICENSE-cmudict.txt). Usage: python3 tools/build-ipa.py path/to/cmudict.dict
# One line per word: "word<TAB>ipa". Stress marks go before the syllable (maximal legal onset).
import re, sys
from pathlib import Path

V = {'AA': 'ɑː', 'AE': 'æ', 'AH': 'ʌ', 'AO': 'ɔː', 'AW': 'aʊ', 'AY': 'aɪ', 'EH': 'ɛ', 'ER': 'ɝ', 'EY': 'eɪ',
     'IH': 'ɪ', 'IY': 'iː', 'OW': 'oʊ', 'OY': 'ɔɪ', 'UH': 'ʊ', 'UW': 'uː'}
C = {'B': 'b', 'CH': 'tʃ', 'D': 'd', 'DH': 'ð', 'F': 'f', 'G': 'ɡ', 'HH': 'h', 'JH': 'dʒ', 'K': 'k', 'L': 'l', 'M': 'm',
     'N': 'n', 'NG': 'ŋ', 'P': 'p', 'R': 'r', 'S': 's', 'SH': 'ʃ', 'T': 't', 'TH': 'θ', 'V': 'v', 'W': 'w', 'Y': 'j',
     'Z': 'z', 'ZH': 'ʒ'}
# Consonant clusters that can begin an English syllable.
ONSETS = {tuple(o.split()) for o in '''P R|P L|P Y|B R|B L|B Y|T R|T W|D R|D W|K R|K L|K W|K Y|G R|G L|G W|F R|F L|F Y|
TH R|TH W|SH R|S P|S T|S K|S M|S N|S L|S W|S P R|S P L|S T R|S K R|S K W|S K Y|S P Y|M Y|N Y|V Y|HH Y|L Y|DH R'''.replace('\n', '').split('|')}

def ipa(phones):
    # A final -y with secondary stress in CMU (epistemoloGY) is said as an unstressed /i/.
    if len(phones) > 2 and phones[-1] == 'IY2': phones = phones[:-1] + ['IY0']
    # ...and so is a secondary-stressed /i/ right before another vowel (insIdious, not insˌiːdious).
    phones = [('IY0' if p == 'IY2' and k + 1 < len(phones) and phones[k + 1][-1].isdigit() else p) for k, p in enumerate(phones)]
    # CMU writes "direct" as D ER0 EH1 K T. Dictionaries split it /dəˈrɛkt/: the r starts the next syllable.
    split = []
    for k, p in enumerate(phones):
        if p[:2] == 'ER' and k + 1 < len(phones) and phones[k + 1][-1].isdigit():
            split += ['AH0' if p[-1] != '1' else 'ER_1', 'R']
        else:
            split.append(p)
    phones = split
    syll = [i for i, p in enumerate(phones) if p[-1].isdigit()]
    marks = {}
    if len(syll) > 1:
        prev = -1
        for i in syll:
            stress = phones[i][-1]
            if stress in '12':
                cons = [p for p in phones[prev + 1:i]]
                start = i
                for k in range(len(cons)):  # longest legal onset
                    o = tuple(cons[k:])
                    if len(o) == 1 or o in ONSETS:
                        start = prev + 1 + k
                        break
                if prev == -1: start = 0
                marks[start] = 'ˈ' if stress == '1' else 'ˌ'
            prev = i
        # A secondary stress right before the primary one is dropped (in-ˈter-, not ˌin-ˈter-), as dictionaries print it.
        sylls = [k for k in syll]
        for a, b in zip(sylls, sylls[1:]):
            if phones[a][-1] == '2' and phones[b][-1] == '1':
                for pos, m in list(marks.items()):
                    if m == 'ˌ' and pos <= a and all(not q[-1].isdigit() for q in phones[pos:a]):
                        del marks[pos]
    out = []
    for i, p in enumerate(phones):
        out.append(marks.get(i, ''))
        base, st = (p[:-1], p[-1]) if p[-1].isdigit() else (p, None)
        if p == 'ER_1': out.append('ɜ'); continue
        if base == 'AH' and st == '0': out.append('ə')
        elif base == 'ER': out.append('ɚ' if st == '0' else 'ɝ')
        elif base == 'IH' and st == '0' and i == len(phones) - 1: out.append('i')   # happY
        elif base == 'IY' and st == '0': out.append('i')
        elif base == 'UW' and st == '0': out.append('u')
        elif base in V: out.append(V[base])
        else: out.append(C[base])
    return ''.join(out)

src = sys.argv[1] if len(sys.argv) > 1 else 'cmudict.dict'
seen = {}
for line in Path(src).read_text(encoding='utf-8').splitlines():
    line = line.split('#')[0].strip()
    if not line: continue
    word, *ph = line.split()
    if '(' in word or not re.fullmatch(r"[a-z][a-z'.-]*", word): continue  # first pronunciation only
    seen[word] = ph
# CMU lists some -ate words only as adjectives (illuminate -> ...nIt). When the -ates form says -eɪts, use the verb.
for w, ph in seen.items():
    s3 = seen.get(w + 's')
    if w.endswith('ate') and ph[-2:] in (['IH0', 'T'], ['AH0', 'T']) and s3 and s3[-3:] == ['EY2', 'T', 'S']:
        seen[w] = ph[:-2] + ['EY2', 'T']
seen = {w: ipa(ph) for w, ph in seen.items()}  # EXTRA below is already IPA
# Research and academic words the CMU list does not have (American English, checked by hand).
# Upper-case keys are acronyms said as words; other acronyms are spelled out letter by letter in the app.
EXTRA = {
    'ANCOVA': 'ænˈkoʊvə', 'ANOVA': 'əˈnoʊvə', 'MANOVA': 'məˈnoʊvə', 'ICAP': 'ˈaɪkæp', 'NASA': 'ˈnæsə', 'SPSS': 'ˌɛsˌpiːˌɛsˈɛs',
    'bonferroni': 'ˌbɑːnfəˈroʊni', 'codebook': 'ˈkoʊdbʊk', 'codebase': 'ˈkoʊdbeɪs', 'covariate': 'koʊˈvɛriət',
    'covariates': 'koʊˈvɛriəts', 'eta': 'ˈeɪtə', 'generalizability': 'ˌdʒɛnərəˌlaɪzəˈbɪləti',
    'granularity': 'ˌɡrænjəˈlɛrəti', 'interoperability': 'ˌɪntɚˌɑːpərəˈbɪləti', 'kruskal': 'ˈkrʌskəl',
    'likert': 'ˈlɪkɚt', 'logit': 'ˈloʊdʒɪt', 'probit': 'ˈproʊbɪt', 'metacognition': 'ˌmɛtəkɑːɡˈnɪʃən',
    'metacognitive': 'ˌmɛtəˈkɑːɡnətɪv', 'offload': 'ˈɔːfˌloʊd', 'offloading': 'ˈɔːfˌloʊdɪŋ',
    'operationalize': 'ˌɑːpəˈreɪʃənəˌlaɪz', 'operationalization': 'ˌɑːpəˌreɪʃənələˈzeɪʃən', 'ordinal': 'ˈɔːrdənəl',
    'pairwise': 'ˈpɛrˌwaɪz', 'preregistered': 'priˈrɛdʒɪstɚd', 'preregistration': 'ˌpriːˌrɛdʒɪˈstreɪʃən',
    'relatedness': 'rɪˈleɪtɪdnəs', 'transactive': 'trænˈzæktɪv', 'tukey': 'ˈtuːki', 'affordance': 'əˈfɔːrdəns',
    'affordances': 'əˈfɔːrdənsɪz', 'multimodal': 'ˌmʌltiˈmoʊdəl', 'chatbot': 'ˈtʃætˌbɑːt', 'chatbots': 'ˈtʃætˌbɑːts',
    'replicability': 'ˌrɛplɪkəˈbɪləti', 'reproducibility': 'ˌriːprəˌduːsəˈbɪləti', 'dataset': 'ˈdeɪtəˌsɛt',
    'datasets': 'ˈdeɪtəˌsɛts', 'preprint': 'ˈpriːˌprɪnt', 'conceptualize': 'kənˈsɛptʃuəˌlaɪz',
    'heteroscedasticity': 'ˌhɛtəroʊskəˌdæsˈtɪsəti', 'multicollinearity': 'ˌmʌltikəˌlɪniˈærəti',
    'epistemology': 'ɪˌpɪstəˈmɑːlədʒi', 'ontology': 'ɑːnˈtɑːlədʒi', 'pedagogical': 'ˌpɛdəˈɡɑːdʒɪkəl',
    'guardrail': 'ˈɡɑːrdˌreɪl', 'guardrails': 'ˈɡɑːrdˌreɪlz', 'trade-off': 'ˈtreɪdˌɔːf', 'trade-offs': 'ˈtreɪdˌɔːfs',
    'tradeoff': 'ˈtreɪdˌɔːf', 'inter-rater': 'ˌɪntɚˈreɪtɚ', 'post-hoc': 'ˌpoʊstˈhɑːk', 'post hoc': 'ˌpoʊst ˈhɑːk',
    'transfer': 'ˈtrænsfɚ', 'counterproductive': 'ˌkaʊntɚprəˈdʌktɪv', 'self-determination': 'ˌsɛlf dɪˌtɝməˈneɪʃən', 'review': 'rɪˈvjuː', 'reviews': 'rɪˈvjuːz',
    'type i error': 'ˌtaɪp ˈwʌn ˈɛrɚ', 'type ii error': 'ˌtaɪp ˈtuː ˈɛrɚ', 'a-priori': 'ˌɑː priˈɔːri', 'a priori': 'ˌɑː priˈɔːri',
}
for k, v in EXTRA.items():
    seen[k] = v
root = Path(__file__).resolve().parent.parent
(root / 'data' / 'ipa-us.txt').write_text(''.join(f'{w}\t{p}\n' for w, p in sorted(seen.items())), encoding='utf-8')
print(len(seen), 'words')
for w in ['metacognition', 'ANCOVA', 'interrogate', 'ostensible', 'concomitant', 'illuminate', 'underscore', 'imperative', 'calibration', 'fluency', 'scaffolding', 'education', 'happy', 'water', 'research', 'tutor', 'algorithm']:
    print(w, '/' + seen.get(w, '?') + '/')
