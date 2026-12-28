# Hierarchical Notes

This plugin is a unholy amalgamation of [gr0grig/obsidian-virt-folder](https://github.com/gr0grig/obsidian-virt-folder) and [johansan/notebook-navigator](https://github.com/johansan/notebook-navigator). Your notes are displayed in a hierarchical tree using a frontmatter property to define parent-child relations. Your notes essentially function as "virtual folders", where each note can have multiple parent notes and appear to be in multiple "folders" at once. 

If you create a new note as a child of an existing note, it will be placed into the same folder. If you change which parent a note has to a parent in another folder, the plugin will ask if you want to move the note into that folder. This way you keep some control of where your notes are located on the disk.

## Features

- Browse your notes as a hierarchical tree
- Use the search function to quickly filter the tree by note title and content
- Add icons to notes with icon rules, or set one per note
- Easily export notes and their attachments to a zip file
- Organize notes into custom groups
- Customize the sort order on a per-group basis

## Set a parent

Add a link to a parent note in the `up` frontmatter property:

```yaml
---
up: "[[Parent note]]"
---
```

You can change the parent property in the plugin settings.

## Sort by frontmatter dates

Created and modified sorting use file timestamps by default. In the plugin settings, set **Created date property** and/or **Modified date property** to use frontmatter dates instead. Date and date-time strings such as `2024-01-31` and `2024-01-31T12:30:00Z` are supported. If a property is missing or its date is invalid, that note uses its corresponding file timestamp.

## Open the tree

Run **Open note tree view** from the command palette.

## AI Usage

This project is 95% vibe coded. I threw together a design in Figma and started implementing it, but quickly lost the motivation to keep going and instead moved over to the cuck chair and merely instructed Copilot on how to proceed. I have brought dishonor upon my family and for that I am sorry, but at least the plugin functions the way I wanted it to.
