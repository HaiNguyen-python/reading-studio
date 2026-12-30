# Tests

End-to-end tests with Playwright for Python. The AI service, OpenAlex and MyMemory are mocked.

    python3 -m http.server 8150          # in the project folder
    cd tests && python3 make_sample_pdf.py && python3 e2e.py && python3 e2e_text.py && python3 e2e_vocab.py && python3 e2e_stable.py && python3 e2e_cite.py

    PDF=big.pdf python3 e2e_files.py     # a PDF over 25 MB, stored in parts (make big.pdf: sample.pdf + 60 MB of "%" comment lines)

    python3 e2e_ipad.py                 # iPad and iPhone sizes with an older Safari; needs long.pdf (a big PDF, over 50 MB)
