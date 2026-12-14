# Tests

End-to-end tests with Playwright for Python. The AI service, OpenAlex and MyMemory are mocked.

    python3 -m http.server 8150          # in the project folder
    cd tests && python3 make_sample_pdf.py && python3 e2e.py && python3 e2e_text.py && python3 e2e_vocab.py && python3 e2e_stable.py
