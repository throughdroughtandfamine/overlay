{
  "variables": { "win_delay_load_hook": "false" },
  "targets": [
    {
      "target_name": "rawinput",
      "sources": ["rawinput.c"],
      "include_dirs": ["../../node_modules/node-api-headers/include"],
      "conditions": [["OS=='win'", { "libraries": ["user32.lib"] }]]
    }
  ]
}
