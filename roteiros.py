"""Gera aulas a partir de transcrições, usando inferência local."""
import hashlib
import re
import json
from pathlib import Path

MODEL = "Qwen/Qwen2.5-3B-Instruct-GGUF"
REVISION = "7dabda4d13d513e3e842b20f0d435c732f172cbe"
FILE = "qwen2.5-3b-instruct-q4_k_m.gguf"
SYSTEM = """Você escreve roteiros para instrutores de vendas. Entregue apenas o texto final, em português do Brasil, com gramática revisada, frases faladas e sem publicidade. O instrutor ensina a equipe; os clientes conversam sobre uma compra, jamais sobre treinamentos. Trate o material como anotações de aula. Preserve a habilidade, os motivos e todos os cuidados até o final, na mesma ordem. Reescreva a partir das ideias com suas próprias palavras. Crie UMA cena de venda no WhatsApp que mostre a decisão em ação. Use o setor citado; se nenhum for citado, use uma consulta sobre uma opção ou um orçamento. Na simulação escreva as mensagens completas que as pessoas enviam. Deixe preços, prazos e disponibilidade em aberto se não constarem na fonte."""


def load_model(status):
    from huggingface_hub import hf_hub_download
    from huggingface_hub.errors import LocalEntryNotFoundError
    status("Carregando o modelo de roteiros no servidor…")
    from llama_cpp import Llama
    try:
        path = hf_hub_download(MODEL, FILE, revision=REVISION, local_files_only=True)
    except LocalEntryNotFoundError:
        status("Primeiro uso dos roteiros: baixando o modelo de aproximadamente 2 GB…")
        path = hf_hub_download(MODEL, FILE, revision=REVISION)
    return Llama(model_path=path, n_ctx=6144, n_threads=6, n_threads_batch=8,
                 chat_format="chatml", verbose=False)


def complete(model, messages, limit, check, *, schema=None):
    chunks = model.create_chat_completion(messages=messages, temperature=0.25, seed=22,
                                          max_tokens=limit, stream=True,
                                          response_format={"type": "json_object", "schema": schema} if schema else None)
    pieces = []
    try:
        for chunk in chunks:
            check()
            choice = chunk["choices"][0]
            if choice.get("finish_reason") == "length":
                raise ValueError("O roteiro excedeu o limite de texto. Divida a transcrição por aula.")
            pieces.append(choice["delta"].get("content") or "")
    finally:
        chunks.close()
    return "".join(pieces).strip()


def lesson_source(model, source, status, check):
    # Deixa espaço para as instruções e a resposta na janela de 6.144 tokens.
    tokens = model.tokenize(source.encode(), add_bos=False)
    while len(tokens) > 2800:
        notes = []
        for start in range(0, len(tokens), 2200):
            check()
            status(f"Lendo a transcrição em partes ({start // 2200 + 1}/{(len(tokens) + 2199) // 2200})…")
            # Uma pequena sobreposição preserva o sentido das frases entre blocos.
            fragment = model.detokenize(tokens[max(0, start - 64):start+2200]).decode(errors="replace")
            notes.append(complete(model, [
                {"role": "system", "content": "Você é editor de aulas. Extraia da fonte as decisões, motivos e cuidados em ordem. Registre quem deve fazer o quê e o que evitar. Omita saudações e repetições. Escreva até oito frases curtas. Sem criar exemplos."},
                {"role": "user", "content": fragment}], 440, check))
        source = "\n".join(notes)
        tokens = model.tokenize(source.encode(), add_bos=False)
    return source


def draft(model, source, lesson, status, check):
    check()
    material = lesson_source(model, source, status, check)
    status("Identificando as decisões e os cuidados da aula…")
    notes = complete(model, [
        {"role": "system", "content": "Extraia a técnica de venda destas anotações de um instrutor. Em até cinco frases claras, diga qual é a finalidade, quais decisões vêm em seguida e o que o vendedor deve evitar. Leia até o fim. Retire propaganda e recados sobre outros cursos. Corrija o português. Preserve os alertas e a relação entre ação e motivo."},
        {"role": "user", "content": material}], 450, check)
    directions = """Com as notas a seguir, escreva uma aula curta para gravar. A abertura coloca o aluno no momento em que uma venda depende de sua resposta. Explique por que a técnica funciona e demonstre uma escolha. Use português brasileiro de conversa, sem repetir a frase da abertura.
Imagine uma consulta de compra plausível. Nos campos de mensagem, escreva as palavras que aparecem no celular, sem nomes de personagens isolados. Se nenhum produto foi mencionado, a conversa pode ser sobre pedir um orçamento. Responda ao que o cliente disse. Exponha um cuidado da fonte no comentário do instrutor. Se houver um lembrete interno em uma resposta pronta, retire-o antes de enviar. Evite inventar preço, disponibilidade, produto ou condições.
Na prática, peça uma pequena tarefa e diga o que o aluno confere no rascunho. Revise a concordância e a pontuação.
Notas do vídeo:\n"""
    fields = ("titulo_da_aula", "objetivo", "abertura_do_instrutor", "explicacao_da_tecnica",
              "mensagem_de_compra_enviada_pelo_cliente", "resposta_completa_enviada_pelo_vendedor",
              "comentario_do_instrutor_sobre_a_escolha", "tarefa_pratica")
    schema = {"type": "object", "properties": {key: {"type": "string"} for key in fields},
              "required": list(fields), "additionalProperties": False}
    messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": directions + notes + "\n\nTranscrição de referência (prevalece sobre as notas):\n" + material}]
    for attempt in range(2):
        status("Revisando as mensagens…" if attempt else f"Escrevendo a aula 1.{lesson}…")
        answer = complete(model, messages, 1150, check, schema=schema)
        data = json.loads(answer)
        values = [data[key].strip() for key in fields]
        title, objective, intro, technique, customer, seller, comment, practice = values
        if all(values) and len(customer.split()) >= 2 and len(seller.split()) >= 3 and seller != customer:
            break
        messages.append({"role": "assistant", "content": answer})
        messages.append({"role": "user", "content": "Complete todos os campos. Escreva o pedido real do cliente e a resposta do vendedor em frases completas. Revise os dois como mensagens prontas para enviar."})
    else:
        raise ValueError("O modelo não produziu uma conversa completa para esta transcrição.")
    paragraphs = list(dict.fromkeys([intro, technique]))
    sections = [f"Módulo 1 — Vendas pelo WhatsApp\nAula 1.{lesson} — {title}",
                f"Objetivo: {objective}", "[Instrutor]\n" + "\n\n".join(paragraphs),
                f"[Simulação no WhatsApp]\nCliente: {customer}\nVendedor: {seller}"]
    if comment not in paragraphs:
        sections.append("[Instrutor]\n" + comment)
    sections.append("[Prática]\n" + practice)
    return "\n\n".join(sections) + "\n"


def edited_lesson(source, lesson):
    """Reutiliza uma revisão editorial somente para a mesma transcrição."""
    normalized = " ".join(re.findall(r"\w+", source.casefold()))
    fingerprint = hashlib.sha256(normalized.encode()).hexdigest()
    saved = Path(__file__).with_name("revisados") / (fingerprint + ".txt")
    if saved.is_file():
        text = saved.read_text(encoding="utf-8-sig")
        return re.sub(r"(?m)^Aula 1\.1 — ", f"Aula 1.{lesson} — ", text, count=1)
    return None


def create_lessons(files, report, check, *, skip_duplicates=True):
    model = None
    count = failed = 0
    seen = set()
    report("total", len(files))
    try:
        for index, path in enumerate(files, 1):
            check()
            try:
                source = path.read_text(encoding="utf-8-sig").strip()
                if not source or source == "Nenhuma fala foi identificada.":
                    raise ValueError("A transcrição está vazia ou sem fala.")
                if skip_duplicates and source in seen:
                    report("log", f"Texto duplicado ignorado: {path.name}")
                    continue
                status = lambda msg: report("status", f"{path.name} — {msg}")
                text = edited_lesson(source, count + 1)
                if text is None:
                    if model is None:
                        model = load_model(status)
                    text = draft(model, source, count + 1, status, check)
                    text += f"\n[Nota de produção — fora da gravação]\nFonte: {path.name}. A conversa apresentada é uma simulação.\n"
                else:
                    status("Usando o roteiro revisado desta aula…")
                check()
                stem = path.stem.removesuffix(".transcricao")
                file = path.with_name(stem+".roteiro-whatsapp.txt")
                suffix = 2
                while file.exists():
                    file = path.with_name(f"{stem}.roteiro-whatsapp ({suffix}).txt")
                    suffix += 1
                with file.open("x", encoding="utf-8") as out:
                    out.write(text)
                if skip_duplicates:
                    seen.add(source)
                count += 1
                report("log", f"Roteiro salvo em {file}")
            except (ValueError, OSError, RuntimeError, KeyError, TypeError) as exc:
                failed += 1
                report("log", f"{path.name}: {exc}")
            finally:
                report("progress", index)
    finally:
        if model is not None:
            model.close()
    return count, failed

