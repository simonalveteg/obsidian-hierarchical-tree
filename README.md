# Hierarchical Notes

This plugin is an unholy amalgamation of [gr0grig/obsidian-virt-folder](https://github.com/gr0grig/obsidian-virt-folder) and [johansan/notebook-navigator](https://github.com/johansan/notebook-navigator). Your notes are displayed in a hierarchical tree using a frontmatter property to define parent-child relations. Your notes essentially function as "virtual folders", where each note can have multiple parent notes and appear to be in multiple "folders" at once. 

If you create a new note as a child of an existing note, it will be placed into the same folder. If you change which parent a note has to a parent in another folder, the plugin will ask if you want to move the note into that folder. This way you keep some control of where your notes are located on the disk.

![Vault image](./images/vault-image.png)

## Features

- Browse your notes as a hierarchical tree
- Pin notes and their descendants in a Shortcuts tree
- Pin notes to the top of their siblings in every parent and group
- Reveal the currently open note from the toolbar; press again to cycle through its tree occurrences. While searching, cycling is limited to displayed results
- Toggle auto-reveal from the toolbar; your choice is remembered across restarts
- Use the search function to quickly filter the tree by note title and content
- Add icons to notes with icon rules, or set one per note
- Easily export notes and their attachments to a zip file
- Organize notes into custom groups
- Customize the sort order on a per-group basis

![Group settings](./images/group-settings.png)

## Set a parent

Add a link to a parent note in the `up` frontmatter property:

```yaml
---
up: "[[Parent note]]"
---
```

You can change the parent property in the plugin settings.

## Search

Use `group:`, `path:`, `file:`, `tag:`, `line:`, `section:`, or `[property]` to
search specific parts of a note. Prefix a term or operator with `-` to
exclude matches, for example `-tag:archived` or `-[status:done]`.
`group:` matches a group name exactly (case-insensitively); quote names with
spaces, for example `group:"My projects"`. You can also use a group ID, or
select **Search in group** from a group's context menu. If groups share a
name, the name matches all of them; use an ID to select just one.
If a name matches another group's ID, the ID takes precedence.

## Note icons

Per-note icons are read from and saved to the `icon` frontmatter property by default.
You can change this property in the plugin settings. Changing it does not move
existing icon values.

## Undo actions

Changing parents or icons, moving notes, pinning, editing shortcuts, and deleting
notes show a notice with a **View** button. It opens the action history, where you
can revert single changes or a whole action. You can also open it with the
**Open action history** command. The history keeps the
last 100 actions and is cleared when Obsidian or the plugin reloads. Restoring a
deleted note recreates it; any copy in the trash stays there.

## Bases filters
Custom groups and icon rules use the Bases core plugin. Enable **Bases** under
**Settings → Core plugins** and reload Hierarchical Notes. Select the edit button
on a group or icon rule to configure its icon and Bases filters. Drag the handle
to reorder items, or focus it and use the up and down arrow keys.


## AI Usage

This project is 95% vibe coded. I threw together a design in Figma and started implementing it, but quickly lost the motivation to keep going and instead moved over to the cuck chair and merely instructed Copilot on how to proceed. I have brought dishonor upon my family and for that I am sorry, but at least the plugin functions the way I wanted it to.
