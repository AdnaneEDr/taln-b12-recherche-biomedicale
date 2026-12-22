FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONPATH=/projet \
    HF_HOME=/donnees/modeles \
    HF_HUB_DISABLE_TELEMETRY=1 \
    NLTK_DATA=/donnees/nltk

WORKDIR /projet

# PyTorch CPU et versions du projet, sans Jupyter, inutile pour l'interface
COPY requirements.txt .
RUN grep -vE '^(notebook|ipykernel)==' requirements.txt > /tmp/requirements.txt \
    && pip install --no-cache-dir --root-user-action=ignore -r /tmp/requirements.txt \
    && rm /tmp/requirements.txt

# Données et modèles vont dans le volume /donnees
RUN useradd --uid 1000 --create-home b12 \
    && mkdir /donnees && chown b12:b12 /donnees \
    && ln -s /donnees/datasets datasets

# Les embeddings sont fournis ; b12 peut les réécrire si le corpus ou le modèle change
COPY --chown=b12:b12 . .

USER b12
EXPOSE 8000
CMD ["python", "docker/demarrer.py"]
