"""Offline checks for the project and user-level IELTS Coach instructions."""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILLS = ROOT / ".agents/skills"
STRATEGY = SKILLS / "ielts-strategy"
FLOW = STRATEGY / "references/notebook.md"
COACH = (ROOT / "AGENTS.md").read_text(encoding="utf-8")


class Instructions(unittest.TestCase):
    def test_agent_matches_project(self):
        text = (ROOT / ".codex/agents/ielts-coach.toml").read_text(encoding="utf-8")
        try:
            import tomllib
        except ModuleNotFoundError:  # Python 3.10
            match = re.search(r'^developer_instructions = """\n(.*?)^"""$', text, re.M | re.S)
            self.assertIsNotNone(match)
            instructions = match.group(1)
        else:
            instructions = tomllib.loads(text)["developer_instructions"]
        self.assertEqual(COACH, instructions)
        roots = ("`.agents/skills/`", "`~/.agents/skills/`", "`~/.codex/skills/`")
        positions = [COACH.index(root) for root in roots]
        self.assertEqual(positions, sorted(positions))
        self.assertIn(FLOW.relative_to(SKILLS).as_posix(), COACH)

    def test_shared_workflow_and_local_references(self):
        for name in ("listening", "reading", "writing", "speaking", "strategy"):
            path = SKILLS / ("ielts-" + name) / "SKILL.md"
            with self.subTest(skill=name):
                text = path.read_text(encoding="utf-8")
                self.assertIn("name: ielts-" + name, text.split("---")[1])
                refs = [path.parent / rel for rel in re.findall(r"\]\(([^):]+\.md)\)", text)]
                self.assertIn(FLOW.resolve(), [ref.resolve() for ref in refs])
                for ref in refs:
                    self.assertTrue(ref.is_file(), ref)
                    self.assertTrue(ref.resolve().is_relative_to(SKILLS.resolve()), ref)
                self.assertNotIn("add_entry", text)
                for rule in ("独立盲评禁止读写", "主教练统一保存", "仅保存知识笔记时不重算阶段"):
                    self.assertIn(rule, text)

    def test_blog_boundaries(self):
        flow = FLOW.read_text(encoding="utf-8")
        for word in ("ielts-blog", "list_entries", "warnings", "revision",
                     "postId", "newTopic=true", "add_entry", "finish_plan"):
            self.assertIn(word, flow)
        for rule in ("独立盲评禁止读写", "主教练写入一次", "仅保存知识笔记时不重算阶段"):
            self.assertIn(rule, flow)
            self.assertIn(rule, COACH)


if __name__ == "__main__":
    unittest.main()
