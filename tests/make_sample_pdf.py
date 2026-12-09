from playwright.sync_api import sync_playwright
paras = []
topics = ["Reinforcement learning (RL) offers a principled way to decide when and how to intervene with students who may be at risk of failing a course.",
"In this study, we use the Open University Learning Analytics Dataset (OULAD), which contains demographic, assessment and virtual learning environment data for 32,593 students.",
"We formulate early intervention as a sequential decision problem in which an agent observes weekly engagement and chooses whether to send a reminder, offer tutoring, or wait.",
"The reward function balances the expected benefit of an intervention against its cost, and a fairness penalty discourages unequal treatment across demographic groups.",
"Results show that a cost-aware policy reduced unnecessary interventions by 31 percent while keeping recall for at-risk students above 0.80.",
"However, the findings are limited by the observational nature of the data, and causal effects of interventions cannot be estimated without a randomised trial."]
html = "<html><body style='font-family:Georgia;font-size:13pt;line-height:1.5;margin:60px'>"
html += "<h1>Reinforcement Learning for Early Educational Intervention</h1><p><i>A cost-aware and fairness-aware approach</i></p>"
for page in range(6):
    html += f"<h2>{['Abstract','1. Introduction','2. Data','3. Method','4. Results','5. Discussion'][page]}</h2>"
    for k in range(5):
        html += "<p>" + " ".join(topics[(page+k+j)%6] for j in range(3)) + "</p>"
    html += "<div style='page-break-after:always'></div>"
html += "</body></html>"
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(); pg.set_content(html); pg.pdf(path="sample.pdf", format="A4"); b.close()
