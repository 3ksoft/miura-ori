{
  description = "Dev shell for miura-ori (3D Origami XPBD, WebGPU on NixOS with NVIDIA)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
  };

  outputs = { self, nixpkgs, ... }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };

      gpuLibs = with pkgs; [
        vulkan-loader
        stdenv.cc.cc.lib
      ];
    in {
      devShells.${system}.default = pkgs.mkShell {
        buildInputs = with pkgs; [
          nodejs
          bun
          vulkan-loader
          vulkan-tools
        ];

        shellHook = ''
          export LD_LIBRARY_PATH="/run/opengl-driver/lib:${pkgs.lib.makeLibraryPath gpuLibs}:$LD_LIBRARY_PATH"
          if [ -f "/run/opengl-driver/share/vulkan/icd.d/nvidia_icd.json" ]; then
            export VK_DRIVER_FILES="/run/opengl-driver/share/vulkan/icd.d/nvidia_icd.json"
            export VK_ICD_FILENAMES="/run/opengl-driver/share/vulkan/icd.d/nvidia_icd.json"
          fi
        '';
      };
    };
}
